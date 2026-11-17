"""The claim loop shared by the estimate, batch and gpu workers.

    python -m platform_models.worker.runner estimate|batch|gpu [--check]          (also `--queue estimate|batch|gpu`, the spelling of deploy/services.yaml)

One process, one job at a time (rule 7: only one heavy job at a time; the host has no room for two fits). The loop:

    ready?            a worker whose job needs state it does not have yet (the estimate worker without the champion fits) does not claim
    claim             ops.claim(worker, queues, capabilities, lease): the lease is the contract with the queue. A worker that dies mid-job simply stops extending
                      it; the next claim of ANY worker of the queue takes the job over when the lease has expired (attempts + 1, event 'lease_expired'), and a job
                      whose lease expires on its last attempt is finished as failed (docs/contracts/jobs-202.md section 6)
    run               the handler, with a LeaseKeeper thread extending the lease on its own connection; batch and gpu jobs get a models.run row and
                      models.run_event rows (what the old progress.jsonl held, queryable)
    complete / fail   ops.complete, or ops.fail('<code>: <sentence>') with the codes of docs/contracts/jobs-202.md section 5; a job whose lease was lost is NOT
                      reported (another worker owns it now)
    idle              LISTEN ops_job_queued; wakes at once on an enqueue, otherwise looks again every IDLE_S seconds

SIGTERM and SIGINT start a DRAIN: no new claim; the running job gets WORKER_DRAIN_S seconds to finish (a subprocess handler is asked to stop sooner by the
handler itself); past that, the job is handed back (ops.fail retry, no delay) and the process exits. A kill -9 leaves the lease to expire, which is the
requeue path the plan's verification exercises.

Environment (names only): WORKER_NAME, WORKER_LEASE_S, WORKER_HEARTBEAT_S, WORKER_DRAIN_S, WORKER_IDLE_S, WORKER_NICE, WORKER_CORES, plus those of common.py.
"""
from __future__ import annotations

import os
import signal
import sys
import threading
import time
import traceback
from dataclasses import dataclass
from typing import Any, Callable

import psycopg
from psycopg.types.json import Jsonb

from . import common, jobs
from .common import ConfigError, jlog


class JobFailed(Exception):
    """End the job as failed (or requeue it). `code` is one of docs/contracts/jobs-202.md section 5's failure vocabulary."""

    def __init__(self, code: str, message: str, *, retry: bool = False, delay_s: int | None = None):
        super().__init__(f"{code}: {message}")
        self.code, self.message, self.retry, self.delay_s = code, message, retry, delay_s


class JobCancelled(Exception):
    """An administrator cancelled the job (or the lease was lost): stop at once."""


@dataclass
class Spec:
    role: str
    queues: list[str]
    capabilities: list[str]
    handlers: dict[str, Callable[["JobCtx", dict], dict | None]]
    lease_s: int = 900
    heartbeat_s: float = 60.0
    drain_s: float = 300.0
    idle_s: float = 2.0
    beat_s: float = 30.0
    run_rows: bool = True                                   # a models.run row (and events) per job: yes for batch and gpu, no for the many short estimates
    ready: Callable[["Worker"], bool] | None = None
    tick: Callable[["Worker"], None] | None = None          # housekeeping, called on every turn of the loop (keep it cheap)
    on_start: Callable[["Worker"], None] | None = None
    on_stop: Callable[["Worker"], None] | None = None
    info: Callable[["Worker"], dict] | None = None          # extra facts for the worker_heartbeat row
    version: str | None = None


class JobCtx:
    """What a handler sees of its job."""

    def __init__(self, worker: "Worker", job: jobs.Job):
        self.worker, self.job = worker, job
        self.run_id: int | None = None
        self.progress_doc: dict | None = None
        self.keeper: jobs.LeaseKeeper | None = None
        self.events = 0

    # -- state
    @property
    def cancelled(self) -> bool:
        return bool(self.keeper is not None and self.keeper.cancel.is_set())

    @property
    def lost(self) -> bool:
        return bool(self.keeper is not None and self.keeper.lost.is_set())

    @property
    def draining(self) -> bool:
        return self.worker.stop_ev.is_set()

    def check(self) -> None:
        """Raise JobCancelled when the job must stop now (cancelled, lease lost). Handlers call it between steps."""
        if self.cancelled or self.lost:
            raise JobCancelled("cancelled" if self.cancelled else "lease lost")

    # -- reporting
    def progress(self, fraction: float | None = None, step: str | None = None) -> None:
        """What GET /api/jobs/{id} shows as progress ({fraction 0..1, step code}); stored with the next heartbeat."""
        doc: dict[str, Any] = {}
        if fraction is not None:
            doc["fraction"] = round(max(0.0, min(1.0, float(fraction))), 4)
        if step is not None:
            doc["step"] = step
        self.progress_doc = doc or None

    def event(self, name: str, data: dict | None = None, level: str = "info") -> None:
        """A line in the log and, for batch and gpu jobs, a row in models.run_event."""
        self.events += 1
        jlog(name, level, job=self.job.public_id, **({"data": data} if data else {}))
        if self.run_id is not None:
            try:
                self.worker.conn.execute("INSERT INTO models.run_event (run_id, level, event, data) VALUES (%s, %s, %s, %s)",
                                         (self.run_id, level, name[:200], Jsonb(data) if data is not None else None))
            except psycopg.Error as e:   # an event must never fail the job
                jlog("run_event_error", "warning", error=type(e).__name__)


class Worker:
    def __init__(self, spec: Spec, name: str):
        self.spec, self.name = spec, name
        self.stop_ev = threading.Event()
        self.stop_at: float | None = None
        self.conn = None
        self.current: JobCtx | None = None
        self.stats = {"claimed": 0, "succeeded": 0, "failed": 0, "requeued": 0, "lost": 0, "cancelled": 0}
        self._last_beat = 0.0
        self.started = time.time()
        self.extra: dict[str, Any] = {}              # handler-owned facts (estimate: loaded set, fits state)

    # ------------------------------------------------------------------------------------------------ connection
    def connect(self) -> None:
        if self.conn is not None:
            try:
                self.conn.close()
            except Exception:  # noqa: BLE001
                pass
        self.conn = common.connect(self.spec.role, application_name=f"platform-worker-{self.name}")
        self.conn.execute("SET TIME ZONE 'UTC'")
        self.conn.execute("LISTEN ops_job_queued")

    def new_connection(self):
        return common.connect(self.spec.role, application_name=f"platform-worker-{self.name}-aux")

    # ------------------------------------------------------------------------------------------------ signals and drain
    def request_stop(self, why: str = "signal") -> None:
        if self.stop_ev.is_set():
            return
        self.stop_at = time.time()
        self.stop_ev.set()
        jlog("drain_started", "warning", why=why, running=None if self.current is None else self.current.job.public_id, drain_s=self.spec.drain_s)
        if self.current is not None:
            threading.Thread(target=self._drain_backstop, name="drain-backstop", daemon=True).start()

    def drain_expired(self) -> bool:
        return self.stop_at is not None and time.time() - self.stop_at >= self.spec.drain_s

    #: seconds the backstop waits BEYOND the drain time: a cooperative handler (a child process) stops its child at the drain time (SIGTERM, up to 20 s, then SIGKILL) and
    #: hands the job back itself; the backstop is only for a handler that cannot be interrupted
    BACKSTOP_EXTRA_S = 30.0

    def _drain_backstop(self) -> None:
        """The running job did not finish inside the drain time and its handler did not stop it either: hand the job back, kill the children, leave."""
        deadline = (self.stop_at or time.time()) + self.spec.drain_s + self.BACKSTOP_EXTRA_S
        while time.time() < deadline:
            if self.current is None:
                return
            time.sleep(0.5)
        ctx = self.current
        if ctx is None:
            return
        jlog("drain_timeout", "error", job=ctx.job.public_id)
        try:
            c = self.new_connection()
            jobs.fail(c, ctx.job, "store_unavailable: the worker stopped before the job finished (drain time over)", retry=True, delay_s=0)
        except Exception as e:  # noqa: BLE001
            jlog("drain_handback_failed", "error", error=type(e).__name__)
        try:
            from . import child
            child.kill_all()
        except Exception:  # noqa: BLE001
            pass
        os._exit(75)

    # ------------------------------------------------------------------------------------------------ the loop
    def run(self) -> int:
        spec = self.spec
        signal.signal(signal.SIGTERM, lambda *_: self.request_stop("SIGTERM"))
        signal.signal(signal.SIGINT, lambda *_: self.request_stop("SIGINT"))
        backoff = 1.0
        jlog("worker_starting", name=self.name, role=spec.role, queues=spec.queues, capabilities=spec.capabilities, lease_s=spec.lease_s,
             heartbeat_s=spec.heartbeat_s, pid=os.getpid(), kinds=sorted(spec.handlers))
        while not self.stop_ev.is_set():
            try:
                if self.conn is None or self.conn.closed:
                    self.connect()
                    if spec.on_start is not None and not self.extra.get("_started"):
                        spec.on_start(self)
                        self.extra["_started"] = True
                    backoff = 1.0
                self._beat()
                if spec.tick is not None:
                    spec.tick(self)
                if spec.ready is not None and not spec.ready(self):
                    self._idle(1.0)
                    continue
                job = jobs.claim(self.conn, self.name, spec.queues, spec.capabilities, spec.lease_s)
                if job is None:
                    self._idle(spec.idle_s)
                    continue
                self.stats["claimed"] += 1
                self._run_job(job)
            except (psycopg.OperationalError, psycopg.InterfaceError) as e:
                jlog("database_unavailable", "warning", error=type(e).__name__, retry_in_s=round(backoff, 1))
                self.conn = None
                self.stop_ev.wait(backoff)
                backoff = min(30.0, backoff * 1.7)
            except Exception as e:  # noqa: BLE001 - the loop must survive a bug in housekeeping; the job handler has its own net
                jlog("worker_error", "error", error=type(e).__name__, detail=str(e)[:300], trace=traceback.format_exc()[-1500:])
                self.stop_ev.wait(2.0)
        jlog("worker_stopping", stats=self.stats)
        if spec.on_stop is not None:
            try:
                spec.on_stop(self)
            except Exception as e:  # noqa: BLE001
                jlog("on_stop_error", "warning", error=type(e).__name__)
        try:
            if self.conn is not None:
                self.conn.close()
        except Exception:  # noqa: BLE001
            pass
        return 0

    def _idle(self, seconds: float) -> None:
        """Wait for an enqueue notification, the stop flag, or the timeout, whichever comes first."""
        end = time.monotonic() + seconds
        while not self.stop_ev.is_set():
            left = end - time.monotonic()
            if left <= 0:
                return
            for _ in self.conn.notifies(timeout=min(left, 1.0), stop_after=1):
                return

    def _beat(self) -> None:
        now = time.monotonic()
        if now - self._last_beat < self.spec.beat_s:
            return
        self._last_beat = now
        info = {"stats": self.stats, "rss_mb": round(common.rss_mb(), 1), "mem_available_mb": common.mem_available_mb(), "uptime_s": round(time.time() - self.started)}
        if self.spec.info is not None:
            info.update(self.spec.info(self))
        jobs.worker_beat(self.conn, worker=self.name, role=self.spec.role, queues=self.spec.queues, capabilities=self.spec.capabilities, info=info,
                         pid=os.getpid(), host=common.host_name(), version=self.spec.version)

    # ------------------------------------------------------------------------------------------------ one job
    def _run_job(self, job: jobs.Job) -> None:
        spec = self.spec
        ctx = JobCtx(self, job)
        self.current = ctx
        if self.stop_ev.is_set():                       # a stop request arrived between the claim and here: the backstop must still run
            threading.Thread(target=self._drain_backstop, name="drain-backstop", daemon=True).start()
        t0 = time.monotonic()
        jlog("job_claimed", job=job.public_id, kind=job.kind, attempt=job.attempts, max_attempts=job.max_attempts, requested_by=job.requested_by, rid=job.request_id)
        handler = spec.handlers.get(job.kind)
        keeper = jobs.LeaseKeeper(self.new_connection, job, extend_s=spec.lease_s, interval_s=spec.heartbeat_s, progress=lambda: ctx.progress_doc)
        ctx.keeper = keeper
        keeper.start()
        outcome, summary = "failed", {}
        try:
            if spec.run_rows and handler is not None:
                ctx.run_id = self._open_run(job)
            if handler is None:
                raise JobFailed("internal_error", f"this worker has no handler for kind {job.kind!r}", retry=False)
            result = handler(ctx, job.payload)
            if keeper.lost.is_set():
                outcome = "lost"
            elif ctx.cancelled:
                raise JobCancelled("cancelled")
            else:
                ok = jobs.complete(self.conn, job, result)
                outcome = "succeeded" if ok else "lost"
                summary = {"result": _brief(result)}
                if ok:
                    self.stats["succeeded"] += 1
        except JobCancelled:
            if keeper.lost.is_set():
                outcome = "lost"
            else:
                jobs.fail(self.conn, job, "cancelled_by_admin: the job was cancelled", retry=False)
                outcome = "cancelled"
                self.stats["cancelled"] += 1
        except JobFailed as e:
            if keeper.lost.is_set():
                outcome = "lost"
            else:
                res = jobs.fail(self.conn, job, f"{e.code}: {e.message}", retry=e.retry, delay_s=e.delay_s)
                outcome = {"queued": "requeued", "failed": "failed", "cancelled": "cancelled", None: "lost"}.get(res, "failed")
            summary = {"error": f"{e.code}: {e.message}"[:500]}
            if outcome in ("requeued", "failed"):
                self.stats["requeued" if outcome == "requeued" else "failed"] += 1
        except (psycopg.OperationalError, psycopg.InterfaceError):
            raise                                            # the loop reconnects; the lease expires and the job is taken over
        except Exception as e:  # noqa: BLE001 - a bug in a handler: the job fails, the worker lives
            jlog("handler_exception", "error", job=job.public_id, error=type(e).__name__, detail=str(e)[:300], trace=traceback.format_exc()[-1800:])
            if keeper.lost.is_set():
                outcome = "lost"
            else:
                try:
                    res = jobs.fail(self.conn, job, f"internal_error: {type(e).__name__}: {str(e)[:200]}", retry=True)
                    outcome = {"queued": "requeued", "failed": "failed", "cancelled": "cancelled", None: "lost"}.get(res, "failed")
                except (psycopg.OperationalError, psycopg.InterfaceError):
                    raise
            summary = {"error": f"{type(e).__name__}: {str(e)[:300]}"}
            if outcome in ("requeued", "failed"):
                self.stats["requeued" if outcome == "requeued" else "failed"] += 1
        finally:
            keeper.stop()
            keeper.join(timeout=5.0)
            if outcome == "lost":
                self.stats["lost"] += 1
            self._close_run(ctx, outcome, summary)
            self.current = None
            jlog("job_finished", job=job.public_id, kind=job.kind, outcome=outcome, seconds=round(time.monotonic() - t0, 2), attempt=job.attempts)

    # ------------------------------------------------------------------------------------------------ run rows
    def _open_run(self, job: jobs.Job) -> int | None:
        try:
            set_id = job.payload.get("snapshot_set_id") if isinstance(job.payload, dict) else None
            if not isinstance(set_id, int):
                r = self.conn.execute("SELECT snapshot_set_id FROM models.pointer WHERE name = 'serving'").fetchone()
                set_id = r["snapshot_set_id"] if r else None
            params = job.payload if isinstance(job.payload, dict) else {}
            r = self.conn.execute(
                "INSERT INTO models.run (kind, label, status, job_id, snapshot_set_id, params, host, pid) VALUES (%s, %s, 'running', %s, %s, %s, %s, %s) RETURNING id",
                (job.kind[:80], f"{self.name} {job.public_id}", job.id, set_id, Jsonb(params), common.host_name(), os.getpid())).fetchone()
            return int(r["id"])
        except psycopg.Error as e:
            jlog("run_row_error", "warning", error=type(e).__name__, detail=str(e)[:200])
            return None

    def _close_run(self, ctx: JobCtx, outcome: str, summary: dict) -> None:
        if ctx.run_id is None:
            return
        status = {"succeeded": "succeeded", "cancelled": "cancelled"}.get(outcome, "failed")
        try:
            self.conn.execute("UPDATE models.run SET status = %s, finished_at = now(), summary = %s WHERE id = %s",
                              (status, Jsonb({"outcome": outcome, "events": ctx.events, **summary}), ctx.run_id))
        except psycopg.Error as e:
            jlog("run_row_error", "warning", error=type(e).__name__, detail=str(e)[:200])


def _brief(result: Any) -> Any:
    """A result for the run row: small values as they are, anything bigger as its size."""
    import json
    try:
        s = json.dumps(result, default=str)
    except (TypeError, ValueError):
        return "(unserialisable)"
    return result if len(s) <= 4000 else {"bytes": len(s)}


# ---------------------------------------------------------------------------------------------------------------- entry point
def build_spec(role: str, env) -> Spec:
    if role == "estimate":
        from . import estimate
        return estimate.make_spec(env)
    if role == "batch":
        from . import batch
        return batch.make_spec(env)
    if role == "gpu":
        from . import gpu
        return gpu.make_spec(env)
    raise ConfigError(f"no job worker for role {role!r}")


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    check_only = "--check" in argv
    argv = [a for a in argv if a != "--check"]
    if "--queue" in argv and argv.index("--queue") + 1 < len(argv):       # deploy/services.yaml starts the workers as `runner --queue estimate|batch|gpu`
        role = argv[argv.index("--queue") + 1]
    else:
        role = argv[0] if argv else ""
    try:
        common.check_environment(role)
    except ConfigError as e:
        raise common.fail_config(str(e)) from None
    common.prepare_environment(role, os.environ)
    resources = common.apply_resources(role)
    from platform_models import startup_assert
    startup_assert.enforce()
    try:
        spec = build_spec(role, os.environ)
    except ConfigError as e:
        raise common.fail_config(str(e)) from None
    name = os.environ.get("WORKER_NAME") or f"{role}-1"
    if check_only:
        jlog("check_ok", role=role, name=name, queues=spec.queues, capabilities=spec.capabilities, kinds=sorted(spec.handlers), resources=resources)
        return 0
    jlog("resources_applied", **resources)
    return Worker(spec, name).run()


if __name__ == "__main__":
    # `python -m platform_models.worker.runner` runs THIS file as __main__, a second copy of the module: JobFailed, JobCancelled, Spec and Worker defined here would be
    # different classes from the ones the handler modules import (`from .runner import JobFailed`), and `except JobFailed` would never match what a handler raises.
    # So the real work is started from the module under its real name.
    from platform_models.worker.runner import main as _main
    sys.exit(_main())
