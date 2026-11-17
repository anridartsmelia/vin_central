"""Database side of the compute path, as role vin_models: the estimate cache, the job queue (only through the ops.* functions), the estimate workers' state.

vin_models has no table privilege on schema ops; it enqueues and reads a job's state through the SECURITY DEFINER functions of ops/0004 and ops/0008
(ops.enqueue, ops.job_status). It reads models.* and writes models.estimate_cache (ops/models migrations 0003 and 0004).

Connections: a small pool of autocommit connections (hotswap.connect) shared by the request threads, and ONE dedicated LISTEN connection (JobWaiter) that wakes
the threads that wait for a job. The LISTEN is a convenience: a missed notification costs at most one poll interval (the cache row is the truth).
"""
from __future__ import annotations

import collections
import contextlib
import json
import queue
import statistics
import threading
import time
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from .. import hotswap
from .. import logging as plog
from ..identity import ApiError
from . import keys

#: how long an estimate worker's state row may be silent before it is not believed (the worker refreshes it about every 15 s)
WORKER_FRESH_S = 60
#: the median job time used until this process has seen a real one (about 6.6 s unmodified, measured; 5.5 s for the golden Camry)
DEFAULT_JOB_S = 7.0
WORKER_KIND = keys.WORKER_KIND


# ---------------------------------------------------------------------------------------------------------------- pool
class Pool:
    """A bounded LIFO pool of autocommit connections. A connection that failed is closed, never returned."""

    def __init__(self, size: int = 6, factory=None, wait_s: float = 5.0):
        self._size = size
        self._wait_s = wait_s
        self._factory = factory or (lambda: hotswap.connect(application_name="platform-models-compute"))
        self._q: "queue.LifoQueue[Any]" = queue.LifoQueue()
        self._made = 0
        self._lock = threading.Lock()

    def _take(self):
        try:
            return self._q.get_nowait()
        except queue.Empty:
            pass
        with self._lock:
            if self._made < self._size:
                self._made += 1
                make = True
            else:
                make = False
        if make:
            try:
                c = self._factory()
                c.execute("SET TIME ZONE 'UTC'")
                return c
            except BaseException:
                with self._lock:
                    self._made -= 1
                raise
        try:
            return self._q.get(timeout=self._wait_s)
        except queue.Empty:
            raise ApiError(503, "busy", "The system is busy. Try again in a few seconds.", retry_after_s=3, reason="database pool exhausted") from None

    @contextlib.contextmanager
    def conn(self):
        c = self._take()
        bad = False
        try:
            yield c
        except (psycopg.OperationalError, psycopg.InterfaceError):
            bad = True
            raise
        finally:
            if bad or c.closed or c.broken or c.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
                try:
                    c.close()
                except Exception:  # noqa: BLE001
                    pass
                with self._lock:
                    self._made -= 1
            else:
                self._q.put(c)


POOL = Pool()


# ---------------------------------------------------------------------------------------------------------------- the cache
def cache_get(conn, key: str, set_id: int) -> dict | None:
    """The cached answer (and count the hit), or None. A row of another snapshot set or an expired one is a miss."""
    row = conn.execute(
        "UPDATE models.estimate_cache SET hit_count = hit_count + 1, last_hit_at = now() "
        "WHERE cache_key = %s AND snapshot_set_id = %s AND (expires_at IS NULL OR expires_at > now()) RETURNING response",
        (key, set_id)).fetchone()
    return row["response"] if row else None


def cache_peek(conn, key: str, set_id: int) -> dict | None:
    """Like cache_get without counting a hit (the waiting loop looks several times)."""
    row = conn.execute("SELECT response FROM models.estimate_cache WHERE cache_key = %s AND snapshot_set_id = %s AND (expires_at IS NULL OR expires_at > now())",
                       (key, set_id)).fetchone()
    return row["response"] if row else None


def cache_put(conn, *, key: str, set_id: int, fit_version: str, request: dict, response: dict, ttl_s: float = keys.CACHE_TTL_S) -> None:
    """Write (or replace) one row (the same statement the estimate worker runs). The response must be JSON-safe (keys.normalize)."""
    conn.execute(keys.CACHE_UPSERT, (key, set_id, fit_version, Jsonb(request), Jsonb(response), ttl_s))


# ---------------------------------------------------------------------------------------------------------------- jobs
@dataclass
class Enqueued:
    job_id: int
    created: bool
    status: str


def enqueue(conn, *, kind: str, queue_name: str, payload: dict, dedupe: str, requested_by: str | None, rid: str | None, max_attempts: int = 3) -> Enqueued:
    try:
        row = conn.execute("SELECT job_id, created, status FROM ops.enqueue(%s, %s, %s, %s, %s::text[], 0, %s, NULL::timestamptz, %s, %s)",
                           (kind, queue_name, Jsonb(payload), dedupe, [], max_attempts, requested_by, rid)).fetchone()
    except psycopg.errors.InsufficientPrivilege:
        plog.event("enqueue_not_granted", "error", queue=queue_name, kind=kind)
        raise ApiError(500, "internal_error", "Something went wrong on our side.", reason="role has no enqueue grant on the queue") from None
    return Enqueued(int(row["job_id"]), bool(row["created"]), row["status"])


@dataclass
class JobState:
    status: str                     # queued | running | succeeded | failed | cancelled
    attempts: int
    max_attempts: int
    queue_position: int | None
    error: str | None
    result: dict | None
    started_at: Any
    finished_at: Any

    @property
    def error_code(self) -> str | None:
        """The code a worker wrote before the first ': ' (docs/contracts/jobs-202.md section 5), or the database's own texts mapped to codes."""
        e = self.error
        if not e:
            return None
        head = e.split(": ", 1)[0].strip()
        if head in ("fit_failed", "store_unavailable", "pointer_moved", "fits_loading", "cancelled_by_admin", "internal_error", "invalid_input", "promote_gate_failed"):
            return head
        if "lease expired" in e:
            return "lease_expired"
        return "internal_error"


def job_state(conn, job_id: int) -> JobState | None:
    r = conn.execute("SELECT status, attempts, max_attempts, queue_position, error, result, started_at, finished_at FROM ops.job_status(%s)", (job_id,)).fetchone()
    if r is None:
        return None
    return JobState(r["status"], r["attempts"], r["max_attempts"], None if r["queue_position"] is None else int(r["queue_position"]), r["error"], r["result"],
                    r["started_at"], r["finished_at"])


# ---------------------------------------------------------------------------------------------------------------- the workers' state
@dataclass
class FitsState:
    ready: bool                     # at least one estimate worker holds the champion fits of THIS serving set
    workers: int                    # fresh estimate worker rows (any state)
    warm_job: int | None            # ops.job id of the warm job a worker enqueued, when one is known
    reason: str                     # fits_loading | no_worker | set_mismatch | pointer_mismatch | load_failed


#: What a worker says when it will NOT become ready by waiting: the serving set is one the library cannot serve (its newest snapshots by name are other directories), or its
#: dataset cannot be read. These are not "warming": nothing is loading, nothing will end by itself, so the API says so (503 models_unavailable) instead of 202 forever.
STUCK_REASONS = ("pointer_mismatch", "load_failed")


def fits_state(conn, set_id: int) -> FitsState:
    rows = conn.execute(
        "SELECT snapshot_set_id, summary FROM models.run WHERE kind = %s AND status = 'running' AND updated_at > now() - make_interval(secs => %s) "
        "ORDER BY updated_at DESC", (WORKER_KIND, WORKER_FRESH_S)).fetchall()
    ready = any(r["snapshot_set_id"] == set_id and (r["summary"] or {}).get("fits_ready") is True for r in rows)
    stuck = [(r["summary"] or {}).get("reason") for r in rows
             if r["snapshot_set_id"] == set_id and (r["summary"] or {}).get("fits_ready") is not True and (r["summary"] or {}).get("reason") in STUCK_REASONS]
    warm = None
    for r in rows:
        w = (r["summary"] or {}).get("warm_job")
        if isinstance(w, int) and (r["summary"] or {}).get("snapshot_set_id", r["snapshot_set_id"]) in (set_id, None):
            warm = w
            break
    if ready:
        reason = "ready"
    elif not rows:
        reason = "no_worker"
    elif all(r["snapshot_set_id"] != set_id for r in rows):
        reason = "set_mismatch"
    elif stuck and len(stuck) == sum(1 for r in rows if r["snapshot_set_id"] == set_id):
        reason = stuck[0]                    # every worker that looks at this set has given up on it
    else:
        reason = "fits_loading"
    return FitsState(ready, len(rows), warm, reason)


# ---------------------------------------------------------------------------------------------------------------- durations (eta_s)
class Durations:
    """The last job durations this process has seen: the median is the eta hint (a hint, not a promise)."""

    def __init__(self, n: int = 50):
        self._d: "collections.deque[float]" = collections.deque(maxlen=n)
        self._lock = threading.Lock()

    def add(self, seconds: float) -> None:
        if 0 < seconds < 3600:
            with self._lock:
                self._d.append(seconds)

    def median(self) -> float:
        with self._lock:
            return statistics.median(self._d) if self._d else DEFAULT_JOB_S


DURATIONS = Durations()


# ---------------------------------------------------------------------------------------------------------------- waiting for a job
class JobWaiter:
    """ONE connection LISTENs on ops_job_done; request threads wait on events keyed by job id. Starts lazily, reconnects on its own."""

    def __init__(self, factory=None):
        self._factory = factory or (lambda: hotswap.connect(application_name="platform-models-listen"))
        self._lock = threading.Lock()
        self._events: dict[int, set[threading.Event]] = {}
        self._thread: threading.Thread | None = None
        self.notifies = 0
        self.connected = threading.Event()

    def start(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._thread = threading.Thread(target=self._run, name="job-waiter", daemon=True)
            self._thread.start()

    def register(self, job_id: int) -> threading.Event:
        self.start()
        ev = threading.Event()
        with self._lock:
            self._events.setdefault(job_id, set()).add(ev)
        return ev

    def unregister(self, job_id: int, ev: threading.Event) -> None:
        with self._lock:
            s = self._events.get(job_id)
            if s is not None:
                s.discard(ev)
                if not s:
                    self._events.pop(job_id, None)

    def _wake(self, job_id: int | None) -> None:
        with self._lock:
            targets = [e for s in self._events.values() for e in s] if job_id is None else list(self._events.get(job_id, ()))
        for e in targets:
            e.set()

    def _run(self) -> None:
        while True:
            conn = None
            try:
                conn = self._factory()
                conn.execute("LISTEN ops_job_done")
                self.connected.set()
                self._wake(None)        # anything that finished while the connection was down: look again
                while True:
                    for n in conn.notifies(timeout=5.0, stop_after=1):
                        self.notifies += 1
                        try:
                            self._wake(int(json.loads(n.payload)["id"]))
                        except (ValueError, KeyError, TypeError):
                            self._wake(None)
            except Exception as e:  # noqa: BLE001 - reconnect; the waiters fall back to polling meanwhile
                self.connected.clear()
                plog.event("job_waiter_error", "warning", error=type(e).__name__)
                time.sleep(2.0)
            finally:
                if conn is not None:
                    try:
                        conn.close()
                    except Exception:  # noqa: BLE001
                        pass


WAITER = JobWaiter()
