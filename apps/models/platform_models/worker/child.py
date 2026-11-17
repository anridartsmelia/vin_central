"""Run a library command as a child process of a batch or gpu worker.

A backtest, a warm of the fits or a training run is a separate OS process, not a thread of the worker: it can be niced and pinned by the worker's own settings
(children inherit them), its memory goes back to the system when it exits, a SIGTERM reaches it, and a crash cannot take the worker down with the lease.

    run_child(ctx, argv, ...)   start in its own process group, stream stdout+stderr line by line (the first lines and every Nth one become run events; `line_cb` sees all),
                                watch the job: a cancel, a lost lease, a drain that ran out, or `timeout_s` stops the group (SIGTERM, then SIGKILL after `grace_s`)

The child's environment is built from a WHITELIST of the worker's own (no database DSN, no secret of any kind): the library needs the staged lab path, the data root,
the Oracle port that is closed on stage and a handful of switches.
"""
from __future__ import annotations

import collections
import os
import signal
import subprocess
import threading
import time
from dataclasses import dataclass
from typing import Callable

from .common import jlog
from .runner import JobCancelled, JobCtx, JobFailed

ENV_KEEP = ("PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "PYTHONPATH", "PYTHONDONTWRITEBYTECODE", "VIRTUAL_ENV", "DEMAND_LAB_HOME", "VIN_STAGE", "VIN_PLATFORM_ROLE",
            "VIN_ORACLE_URL", "VINPRICE_WARM", "VIN_CENTRAL_HOME", "VINCENTRAL_ENV", "DATA_ROOT", "PRICE_ENGINE_PACKAGE", "FIT_VERSION", "VINPRICE_FIT_THREADS",
            "PLATFORM_VERSION", "WORKER_CORES", "WORKER_NICE", "CUDA_VISIBLE_DEVICES", "NVIDIA_VISIBLE_DEVICES", "OMP_NUM_THREADS", "MKL_NUM_THREADS")
DEFAULT_GRACE_S = 20.0


def child_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    env = {k: os.environ[k] for k in ENV_KEEP if k in os.environ}
    env["VINPRICE_WARM"] = "0"
    env.update(extra or {})
    return env


@dataclass
class ChildResult:
    returncode: int
    tail: list[str]
    seconds: float
    stopped: str | None = None        # cancelled | lost | drain | timeout | None


#: the children this process started and that have not exited: the drain backstop kills them before the worker leaves (a child has its own session and would outlive it)
ACTIVE: set[subprocess.Popen] = set()


def kill_all() -> None:
    for p in list(ACTIVE):
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass


def _terminate(p: subprocess.Popen, grace_s: float) -> None:
    try:
        os.killpg(p.pid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError):
        return
    end = time.monotonic() + grace_s
    while time.monotonic() < end:
        if p.poll() is not None:
            return
        time.sleep(0.2)
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def run_child(ctx: JobCtx, argv: list[str], *, env: dict[str, str] | None = None, cwd: str | None = None, line_cb: Callable[[str], None] | None = None,
              timeout_s: float | None = None, grace_s: float = DEFAULT_GRACE_S, quiet_lines: int = 30, every: int = 25) -> ChildResult:
    """Run `argv`; returns when the child has exited. Raises JobCancelled when the job was cancelled or its lease lost (after stopping the child)."""
    t0 = time.monotonic()
    p = subprocess.Popen(argv, cwd=cwd, env=env if env is not None else child_env(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
                         start_new_session=True)
    ACTIVE.add(p)
    tail: collections.deque[str] = collections.deque(maxlen=40)
    count = {"n": 0}

    def read() -> None:
        assert p.stdout is not None
        for raw in p.stdout:
            line = raw.rstrip("\n")
            tail.append(line[:400])
            count["n"] += 1
            if line_cb is not None:
                try:
                    line_cb(line)
                except Exception:  # noqa: BLE001 - a bad parser must not stop the child's output from being drained
                    pass
            if count["n"] <= quiet_lines or count["n"] % every == 0:
                ctx.event("output", {"n": count["n"], "line": line[:300]})

    reader = threading.Thread(target=read, name="child-output", daemon=True)
    reader.start()
    jlog("child_started", job=ctx.job.public_id, pid=p.pid, argv0=os.path.basename(argv[0]), args=[a for a in argv[1:] if not a.startswith("--dsn")][:12])
    stopped: str | None = None
    while p.poll() is None:
        time.sleep(0.4)
        if ctx.lost:
            stopped = "lost"
        elif ctx.cancelled:
            stopped = "cancelled"
        elif ctx.worker.drain_expired():
            stopped = "drain"
        elif timeout_s is not None and time.monotonic() - t0 > timeout_s:
            stopped = "timeout"
        if stopped:
            jlog("child_stopping", "warning", job=ctx.job.public_id, why=stopped, pid=p.pid)
            _terminate(p, grace_s)
            break
    p.wait()
    ACTIVE.discard(p)
    reader.join(timeout=5.0)
    res = ChildResult(returncode=p.returncode, tail=list(tail), seconds=round(time.monotonic() - t0, 2), stopped=stopped)
    jlog("child_finished", job=ctx.job.public_id, returncode=p.returncode, seconds=res.seconds, stopped=stopped)
    if stopped in ("cancelled", "lost"):
        raise JobCancelled(stopped)
    if stopped == "drain":
        raise JobFailed("store_unavailable", "the worker stopped before the job finished (drain time over); the job runs again", retry=True, delay_s=0)
    if stopped == "timeout":
        raise JobFailed("internal_error", f"the command ran longer than {timeout_s:.0f} s and was stopped", retry=False)
    return res
