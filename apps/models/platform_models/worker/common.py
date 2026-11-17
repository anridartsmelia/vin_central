"""Shared plumbing of the worker processes: configuration checks, resources, the database connection, JSON log lines. Standard library plus psycopg.

Configuration rules (a violation exits with code 78 and a message that names KEYS, never values):

  - VIN_PLATFORM_ROLE must be the role this process runs as (estimate, batch, gpu, tailer). The host watchdog and the memory guard recognise a platform
    process by it: the watchdog never pauses or kills estimate and tailer, and pauses or kills batch and gpu only.
  - a process holds ONE database role's DSN: estimate has DATABASE_URL_MODELS (role vin_models: reads models.*, writes the estimate cache, claims and enqueues through the
    ops.* functions), the others DATABASE_URL_BATCH (role vin_batch). The other DSN, ASSERTION_PRIVATE_KEY and JWT_SECRET are refused when present: a worker never
    receives a secret it does not use.
  - on stage (VIN_STAGE=1) the DSN must point at the stage cluster (port 5434), and VIN_ORACLE_URL is a closed local port (default http://127.0.0.1:9) and never the
    live Oracle (8110): a leak into the live demo fails loudly instead of reaching it. VINPRICE_WARM is forced to 0.

Resources (and rule 7 of section 10): stage processes run at nice 10; estimate and tailer on cores 0-7 (the API's), batch and gpu on cores 8-39.
The launcher (tools/stage/workers.sh) sets them with nice and taskset; this module sets them again from the environment (WORKER_NICE, WORKER_CORES) so a
process started by another launcher (supervisord, a pod) behaves the same.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import socket
import sys
import time
from typing import Any, Mapping
from urllib.parse import urlparse

ROLES = ("estimate", "batch", "gpu", "tailer")
DSN_ENV = {"estimate": "DATABASE_URL_MODELS", "batch": "DATABASE_URL_BATCH", "gpu": "DATABASE_URL_BATCH", "tailer": "DATABASE_URL_BATCH"}
OTHER_DSN = {"estimate": "DATABASE_URL_BATCH", "batch": "DATABASE_URL_MODELS", "gpu": "DATABASE_URL_MODELS", "tailer": "DATABASE_URL_MODELS"}
FORBIDDEN_ENV = ("ASSERTION_PRIVATE_KEY", "JWT_SECRET")
DEFAULT_CORES = {"estimate": "0-7", "tailer": "0-7", "batch": "8-39", "gpu": "8-39"}
DEFAULT_NICE = 10
STAGE_PG_PORT = 5434
CLOSED_ORACLE = "http://127.0.0.1:9"
LIVE_ORACLE_PORT = 8110
EXIT_CONFIG = 78


class ConfigError(Exception):
    """The process is configured in a way that must not run."""


def fail_config(message: str) -> "SystemExit":
    print(json.dumps({"event": "startup_refused", "level": "error", "msg": message}), file=sys.stderr, flush=True)
    return SystemExit(EXIT_CONFIG)


# ---------------------------------------------------------------------------------------------------------------- logging
def jlog(event: str, level: str = "info", **fields: Any) -> None:
    """One JSON object per line on stdout (the launcher redirects it to ~/platform/logs/p28/<name>.log). Never pass a secret."""
    rec = {"ts": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"), "level": level, "event": event, **fields}
    try:
        print(json.dumps(rec, default=str, ensure_ascii=False, separators=(",", ":")), flush=True)
    except (BrokenPipeError, ValueError):   # the log pipe is gone (a closing terminal): never let logging stop a job
        pass


def env_float(name: str, default: float, environ: Mapping[str, str] | None = None) -> float:
    raw = (os.environ if environ is None else environ).get(name)
    if raw in (None, ""):
        return default
    try:
        return float(raw)
    except ValueError:
        raise ConfigError(f"{name} must be a number") from None


def env_int(name: str, default: int, environ: Mapping[str, str] | None = None) -> int:
    return int(env_float(name, float(default), environ))


def stage_mode(environ: Mapping[str, str] | None = None) -> bool:
    return (os.environ if environ is None else environ).get("VIN_STAGE") == "1"


# ---------------------------------------------------------------------------------------------------------------- configuration
def check_environment(role: str, environ: Mapping[str, str] | None = None) -> None:
    """Raise ConfigError for every arrangement a worker of `role` must not run in. Values are never put into a message."""
    env = os.environ if environ is None else environ
    if role not in ROLES:
        raise ConfigError(f"unknown worker role {role!r}; one of {', '.join(ROLES)}")
    if env.get("VIN_PLATFORM_ROLE") != role:
        raise ConfigError(f"VIN_PLATFORM_ROLE must be {role} for this process (the watchdog and the memory guard key on it)")
    for k in FORBIDDEN_ENV:
        if env.get(k):
            raise ConfigError(f"{k} is set in this process's environment; a worker never receives it")
    if env.get(OTHER_DSN[role]):
        raise ConfigError(f"{OTHER_DSN[role]} is set; a {role} worker holds only {DSN_ENV[role]} (one database role per process)")
    dsn = env.get(DSN_ENV[role])
    if not dsn:
        raise ConfigError(f"{DSN_ENV[role]} is missing (the DSN of this worker's database role)")
    if stage_mode(env):
        try:
            from psycopg.conninfo import conninfo_to_dict
            port = conninfo_to_dict(dsn).get("port")        # a URL or key=value form, as registry.db reads it
        except Exception:  # noqa: BLE001 - an unparsable DSN is refused like a wrong one (the message names the key, not the value)
            port = None
        if str(port) != str(STAGE_PG_PORT):
            raise ConfigError(f"{DSN_ENV[role]} does not point at the stage cluster (port {STAGE_PG_PORT}); refusing to run a stage worker against another database")
        url = env.get("VIN_ORACLE_URL")
        if url:
            try:
                if urlparse(url).port == LIVE_ORACLE_PORT:
                    raise ConfigError("VIN_ORACLE_URL names the live Oracle port 8110; a stage process must point it at a closed local port")
            except ValueError:
                raise ConfigError("VIN_ORACLE_URL is not a URL") from None
        host = env.get("HOST")
        if host and host not in ("127.0.0.1", "localhost", "::1"):
            raise ConfigError("HOST is set to a non-loopback address; workers have no port and stage binds nothing but loopback")


THREAD_KEYS = ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS")


def prepare_environment(role: str, env: "os._Environ[str] | dict") -> None:
    """Set what a worker forces for itself: no background warm-up, a closed Oracle on stage, and ONE numeric thread for the estimate worker.

    Why one thread (measured on the host): a lookup is 504 single-row predicts of small scikit-learn models. With the default OpenMP thread count (one per core the
    process may use, here 8) two estimate workers on the same cores spin-wait against each other and a lookup that takes 5.7 s alone does not finish in 400 s; with
    OMP_NUM_THREADS=1 two workers answer in 5.7 s each, with the same canonical answer. The numeric libraries read these variables when numpy is imported, so this runs
    before the library is. WORKER_THREADS overrides (a number); the batch and gpu workers keep the libraries' defaults (their children have the cores 8-39 to themselves)."""
    env["VINPRICE_WARM"] = "0"
    if stage_mode(env) and not env.get("VIN_ORACLE_URL"):
        env["VIN_ORACLE_URL"] = CLOSED_ORACLE
    if role in ("estimate", "tailer"):
        n = str(env.get("WORKER_THREADS") or "1")
        for k in THREAD_KEYS:
            env.setdefault(k, n)


def data_root():
    """The data root this worker reads and writes: DATA_ROOT resolved, or the stage data root. On stage it must BE the stage data root or lie under it (a scratch copy
    for a refit test lives there: ~/platform/data/scratch-p28/...); any other place is refused, so a stage worker can never be pointed at the live tree."""
    from pathlib import Path

    from platform_models import startup_assert
    stage_root = Path(startup_assert.roots()[1])
    raw = os.environ.get("DATA_ROOT")
    p = Path(os.path.realpath(raw)) if raw else stage_root
    if stage_mode() and p != stage_root and stage_root not in p.parents:
        raise ConfigError(f"DATA_ROOT resolves outside the stage data root {stage_root}")
    return p


def parse_cores(spec: str) -> set[int]:
    """'0-7' or '0-3,8,10-11' -> a set of cpu numbers."""
    out: set[int] = set()
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        a, sep, b = part.partition("-")
        lo, hi = int(a), int(b if sep else a)
        if hi < lo:
            raise ConfigError(f"core range {part!r} is reversed")
        out.update(range(lo, hi + 1))
    if not out:
        raise ConfigError("an empty core list")
    return out


def apply_resources(role: str, environ: Mapping[str, str] | None = None) -> dict:
    """nice and cpu affinity from WORKER_NICE / WORKER_CORES (defaults by role). Returns what was applied (for the log)."""
    env = os.environ if environ is None else environ
    applied: dict[str, Any] = {}
    nice = env_int("WORKER_NICE", DEFAULT_NICE, env)
    try:
        os.setpriority(os.PRIO_PROCESS, 0, nice)
        applied["nice"] = nice
    except OSError as e:
        applied["nice_error"] = type(e).__name__
    spec = env.get("WORKER_CORES") or DEFAULT_CORES[role]
    try:
        want = parse_cores(spec)
        have = os.sched_getaffinity(0)
        use = want & have
        if use:
            os.sched_setaffinity(0, use)
            applied["cores"] = spec if use == want else sorted(use)
        else:
            applied["cores_skipped"] = f"none of {spec} exists here"
    except (OSError, AttributeError, ConfigError) as e:
        applied["cores_error"] = type(e).__name__
    return applied


# ---------------------------------------------------------------------------------------------------------------- the database
def connect(role: str, *, application_name: str, autocommit: bool = True):
    """A connection as the worker's database role (dict rows). On stage it refuses any port but the stage cluster's. The DSN is never printed."""
    from platform_models.registry import db
    return db.connect(DSN_ENV[role], autocommit=autocommit, require_port=STAGE_PG_PORT if stage_mode() else None, application_name=application_name)


# ---------------------------------------------------------------------------------------------------------------- process facts
def mem_available_mb(meminfo: str = "/proc/meminfo") -> int:
    try:
        with open(meminfo) as f:
            for line in f:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) // 1024
    except OSError:
        pass
    return 0


def rss_mb(pid: str | int = "self") -> float:
    try:
        with open(f"/proc/{pid}/status") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024.0
    except OSError:
        pass
    return 0.0


def host_name() -> str:
    return socket.gethostname()


def now() -> float:
    return time.time()
