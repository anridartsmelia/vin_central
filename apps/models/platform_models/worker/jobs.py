"""The job queue as a worker sees it: thin wrappers over the ops.* SQL functions of ops/0004 and ops/0008, and the lease keeper.

No table of schema ops is touched directly (the worker roles have no privilege on it): claim, heartbeat, complete, fail, cancel, job_status, worker_beat and
enqueue are SECURITY DEFINER functions that check queue grants and capabilities with session_user. The semantics worth knowing:

  claim       one job, FOR UPDATE SKIP LOCKED, a lease (default 900 s) and attempts + 1; a RUNNING job whose lease expired is taken over (that is the requeue: no reaper
              needs to run for another worker to pick it up); a job whose lease expired on its last attempt is finished as failed instead of being handed out
  heartbeat   extends the lease and stores progress; false when the lease is not held OR a cancel was requested (told apart with job_status, below)
  complete    true when this lease still held the job (a worker that lost its lease finds out here and discards its result)
  fail        'queued' (retry, back-off 15 s, 30 s, 60 s... unless a delay is given), 'failed', 'cancelled' (a cancel was requested), or NULL when the lease was lost
"""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from psycopg.types.json import Jsonb

from .common import jlog


@dataclass
class Job:
    id: int
    kind: str
    queue: str
    payload: dict
    attempts: int
    max_attempts: int
    lease_token: Any
    lease_expires_at: Any
    dedupe_key: str | None = None
    requested_by: str | None = None
    request_id: str | None = None
    capabilities: list[str] = field(default_factory=list)
    cancel_requested: bool = False

    @classmethod
    def from_row(cls, r: dict) -> "Job":
        return cls(id=int(r["id"]), kind=r["kind"], queue=r["queue"], payload=r["payload"] or {}, attempts=int(r["attempts"]), max_attempts=int(r["max_attempts"]),
                   lease_token=r["lease_token"], lease_expires_at=r["lease_expires_at"], dedupe_key=r.get("dedupe_key"), requested_by=r.get("requested_by"),
                   request_id=r.get("request_id"), capabilities=list(r.get("capabilities") or []), cancel_requested=bool(r.get("cancel_requested")))

    @property
    def public_id(self) -> str:
        return f"j{self.id}"


def claim(conn, worker: str, queues: list[str], capabilities: list[str], lease_s: int) -> Job | None:
    rows = conn.execute("SELECT * FROM ops.claim(%s, %s::text[], %s::text[], %s)", (worker, queues, capabilities, int(lease_s))).fetchall()
    return Job.from_row(rows[0]) if rows else None


def heartbeat(conn, job: Job, extend_s: int, progress: dict | None) -> bool:
    return bool(conn.execute("SELECT ops.heartbeat(%s, %s, %s, %s) AS ok", (job.id, job.lease_token, int(extend_s), Jsonb(progress) if progress is not None else None)).fetchone()["ok"])


def complete(conn, job: Job, result: dict | None) -> bool:
    return bool(conn.execute("SELECT ops.complete(%s, %s, %s) AS ok", (job.id, job.lease_token, Jsonb(result) if result is not None else None)).fetchone()["ok"])


def fail(conn, job: Job, error: str, *, retry: bool = True, delay_s: int | None = None) -> str | None:
    """`error` should start with a code from docs/contracts/jobs-202.md section 5 and ': ' (fit_failed, store_unavailable, pointer_moved, internal_error ...)."""
    return conn.execute("SELECT ops.fail(%s, %s, %s, %s, %s) AS st", (job.id, job.lease_token, error[:1900], retry, delay_s)).fetchone()["st"]


def cancel(conn, job_id: int, reason: str) -> str | None:
    return conn.execute("SELECT ops.cancel(%s, %s) AS st", (job_id, reason)).fetchone()["st"]


def status(conn, job_id: int) -> dict | None:
    return conn.execute("SELECT * FROM ops.job_status(%s)", (job_id,)).fetchone()


def worker_beat(conn, *, worker: str, role: str, queues: list[str], capabilities: list[str], info: dict, pid: int, host: str, version: str | None) -> None:
    conn.execute("SELECT ops.worker_beat(%s, %s, %s::text[], %s::text[], %s, %s, %s, %s)", (worker, role, queues, capabilities, Jsonb(info), pid, host, version))


def enqueue(conn, *, kind: str, queue: str, payload: dict, dedupe: str | None, requested_by: str | None, request_id: str | None = None,
            max_attempts: int = 3, capabilities: list[str] | None = None) -> tuple[int, bool, str]:
    r = conn.execute("SELECT job_id, created, status FROM ops.enqueue(%s, %s, %s, %s, %s::text[], 0, %s, NULL::timestamptz, %s, %s)",
                     (kind, queue, Jsonb(payload), dedupe, capabilities or [], max_attempts, requested_by, request_id)).fetchone()
    return int(r["job_id"]), bool(r["created"]), r["status"]


class LeaseKeeper(threading.Thread):
    """Extends the lease of ONE running job on its own connection until stopped.

    Flags (threading.Event): `lost` the lease is gone (another worker took the job over, or it was finished): the handler must stop and its result is discarded;
    `cancel` an administrator asked for the job to stop: the handler stops at its next check and the job ends as cancelled. A failure to reach the database is
    logged and retried at the next beat; it is not treated as a loss (the lease outlives a short outage by design)."""

    def __init__(self, connect_fn: Callable[[], Any], job: Job, *, extend_s: int, interval_s: float, progress: Callable[[], dict | None]):
        super().__init__(name=f"lease-{job.id}", daemon=True)
        self.connect_fn, self.job = connect_fn, job
        self.extend_s, self.interval_s, self.progress = extend_s, interval_s, progress
        self.lost, self.cancel = threading.Event(), threading.Event()
        self._halt = threading.Event()
        self.beats = 0
        self.errors = 0
        self.last_ok = time.monotonic()

    def stop(self) -> None:
        self._halt.set()

    def run(self) -> None:
        conn = None
        while not self._halt.wait(self.interval_s):
            try:
                if conn is None or conn.closed:
                    conn = self.connect_fn()
                ok = heartbeat(conn, self.job, self.extend_s, self.progress())
                self.beats += 1
                self.last_ok = time.monotonic()
                if ok:
                    continue
                st = status(conn, self.job.id)
                if st is None or st["status"] != "running" or int(st["attempts"]) != self.job.attempts:
                    self.lost.set()
                    jlog("lease_lost", "warning", job=self.job.public_id, status=None if st is None else st["status"])
                    break
                if not self.cancel.is_set():
                    self.cancel.set()
                    jlog("cancel_requested", "warning", job=self.job.public_id)
            except Exception as e:  # noqa: BLE001 - the database was unreachable for a moment: keep trying
                self.errors += 1
                jlog("lease_heartbeat_error", "warning", job=self.job.public_id, error=type(e).__name__)
                try:
                    if conn is not None:
                        conn.close()
                except Exception:  # noqa: BLE001
                    pass
                conn = None
        try:
            if conn is not None:
                conn.close()
        except Exception:  # noqa: BLE001
            pass
