"""Follow the registry pointer: build the demand-lab store from the SERVING set's derived directory, and swap it when the pointer moves.

Plan section 4 (e): the API polls the registry pointer every 30 s and on NOTIFY 'serving_changed', builds the new store side by side, swaps
atomically and frees the old one. The library has no such thing yet, so this module does it WITHOUT editing the library, by
replacing two names inside `demandlab.api` (native):

    api._latest  ->  a function that returns the derived directory the pointer names (instead of "the newest directory with cells")
    api.store    ->  a callable that returns the store held here (instead of an lru_cache that rebuilds itself on the first request)

Every handler in api.py reaches the store only through `store()` (30 call sites, all by module global), so replacing the name is enough.
The original `store.__wrapped__` builds the new store while a thread-local override makes `_latest()` answer with the NEW directory; requests
keep reading the old store the whole time. The swap is one attribute assignment under a lock; a request that already holds the old store
finishes on it, and the old one is freed when the last such request ends (gc.collect + malloc_trim follow).

What this does NOT cover (recorded, not hidden; a later library change makes it native): the library's other "newest directory" rules.
`demandlab.vinprice.snap.latest()` (the price targets' inputs: newest derived with spells, newest central) and `model_cards.latest_derived()`
still pick the newest directory by name. On stage there is one derived and one central directory, so they agree with the pointer; after a
promotion that adds a newer directory they would follow the directory, not the pointer, until that change.

Memory: the unmodified library holds about 8 GB per store, so a swap needs about 8 GB more for a moment. A swap (and the first build) is
refused, and retried at the next poll, when MemAvailable would fall within a margin of the memory guard's stop level (12 GB).

Nothing here prints a credential: the DSN is read from DATABASE_URL_MODELS by platform_models.registry.db.connect, which never prints it.
"""
from __future__ import annotations

import ctypes
import gc
import os
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import logging as plog

DB_ENV = "DATABASE_URL_MODELS"
STAGE_PG_PORT = 5434
POLL_S = 30.0


class StoreNotReady(Exception):
    """The demand-lab store is not built yet (or has no serving set). Rendered as 503 models_unavailable."""


class TargetError(Exception):
    """Why the serving set cannot be loaded; `code` is a short machine word for /readyz and the log."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class ServingTarget:
    set_id: int
    derived_label: str
    derived_path: Path
    previous_set_id: int | None = None


class Holder:
    """Everything the process knows about the store it serves. Written under `lock`; read without it (single attribute reads)."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.store: dict | None = None
        self.target: ServingTarget | None = None
        self.generation = 0
        self.built_at: float | None = None
        self.build_s: float | None = None
        self.rss_mb: float | None = None
        self.rss_delta_mb: float | None = None
        self.torch_loaded: bool | None = None
        self.swapping = False
        self.swaps = 0
        self.last_error: str | None = None
        self.refused: str | None = None

    def facts(self) -> dict[str, Any]:
        t = self.target
        return {"snapshot_set_id": t.set_id if t else None, "snapshot": t.derived_label if t else None, "generation": self.generation,
                "swapping": self.swapping, "swaps": self.swaps, "built_at": self.built_at, "build_s": self.build_s,
                "rss_mb": self.rss_mb, "rss_delta_mb": self.rss_delta_mb, "torch_loaded": self.torch_loaded,
                "last_error": self.last_error, "refused": self.refused}


HOLDER = Holder()
BUILD_LOCK = threading.Lock()   # one build at a time: the startup build and every swap
_TLS = threading.local()
_ORIG: Any = None               # the library's own lru_cache'd store()


# ---------------------------------------------------------------------------------------------------------------- the two replaced names
class SwappableStore:
    """Replaces demandlab.api.store: returns the held store, never builds one on a request."""

    def __init__(self, original: Any):
        self._original = original
        self.__wrapped__ = getattr(original, "__wrapped__", original)

    def __call__(self) -> dict:
        s = HOLDER.store
        if s is None:
            raise StoreNotReady("the demand-lab store is not loaded yet")
        return s

    def cache_clear(self) -> None:   # the lru_cache API the library has; nothing to clear here
        return None


def _latest_shim() -> Path:
    override = getattr(_TLS, "path", None)
    if override is not None:
        return override
    t = HOLDER.target
    if t is None:
        raise StoreNotReady("no serving set is loaded")
    return t.derived_path


def install(api_module: Any) -> None:
    """Replace api._latest and api.store (idempotent). Call once, after `import demandlab.api`."""
    global _ORIG
    if isinstance(api_module.store, SwappableStore):
        return
    _ORIG = api_module.store
    if not hasattr(_ORIG, "__wrapped__"):
        raise RuntimeError("demandlab.api.store is not the expected lru_cache wrapper; the library changed and this shim must be revisited")
    api_module.store = SwappableStore(_ORIG)
    api_module._latest = _latest_shim


# ---------------------------------------------------------------------------------------------------------------- helpers
def mem_available_mb(meminfo: str = "/proc/meminfo") -> int:
    try:
        with open(meminfo) as f:
            for line in f:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) // 1024
    except OSError:
        pass
    return 0


def rss_mb() -> float:
    try:
        with open("/proc/self/status") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024.0
    except OSError:
        pass
    return 0.0


def _trim() -> None:
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except (OSError, AttributeError):
        pass


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, "") or default)
    except ValueError:
        return default


def memory_needed_mb() -> int:
    """MemAvailable the host must still have BEFORE a build: the store itself (measured once, else an estimate) plus the guard's stop level and a margin."""
    est = int(HOLDER.rss_delta_mb or _env_int("STORE_EST_MB", 9000))
    return est + _env_int("MEM_STOP_MB", 12288) + _env_int("MEM_MARGIN_MB", 2048)


def stage_mode() -> bool:
    return os.environ.get("VIN_STAGE") == "1"


# ---------------------------------------------------------------------------------------------------------------- the pointer
def connect(*, application_name: str = "platform-models-api"):
    """A read connection as role vin_models (autocommit). On stage it refuses any port but the stage cluster's."""
    from ..registry import db
    return db.connect(DB_ENV, autocommit=True, require_port=STAGE_PG_PORT if stage_mode() else None, application_name=application_name)


def read_target(conn: Any, data_root: str | os.PathLike) -> ServingTarget:
    """The serving set's derived directory, checked: inside the data root, present, with the cells the API needs."""
    from ..registry import db
    s = db.read_serving(conn)
    if s is None:
        raise TargetError("pointer_missing", "models.pointer has no 'serving' row")
    row = s.get("derived")
    if not row:
        raise TargetError("pointer_incomplete", f"snapshot set {s['snapshot_set_id']} has no derived directory")
    root = Path(os.path.realpath(data_root))
    path = Path(os.path.realpath(root / row["rel_path"]))
    if path != root and root not in path.parents:
        raise TargetError("path_outside_data_root", f"derived directory of set {s['snapshot_set_id']} resolves outside the data root")
    if not (path / "backtest" / "cells_market.parquet").exists():
        raise TargetError("derived_not_ready", f"derived directory of set {s['snapshot_set_id']} has no backtest cells yet")
    return ServingTarget(set_id=int(s["snapshot_set_id"]), derived_label=row["label"], derived_path=path,
                         previous_set_id=s.get("previous_snapshot_set_id"))


# ---------------------------------------------------------------------------------------------------------------- building and swapping
def _build(target: ServingTarget) -> tuple[dict, float, float]:
    """The library's own store builder, pointed at `target`. Returns (store, seconds, rss growth in MB)."""
    if _ORIG is None:
        raise RuntimeError("hotswap.install() was not called")
    t0, r0 = time.perf_counter(), rss_mb()
    _TLS.path = target.derived_path
    try:
        store = _ORIG.__wrapped__()
    finally:
        _TLS.path = None
    return store, time.perf_counter() - t0, rss_mb() - r0


def _publish(target: ServingTarget, store: dict, build_s: float, delta_mb: float) -> dict | None:
    with HOLDER.lock:
        old = HOLDER.store
        HOLDER.store = store
        HOLDER.target = target
        HOLDER.generation += 1
        HOLDER.built_at = time.time()
        HOLDER.build_s = round(build_s, 2)
        HOLDER.rss_delta_mb = round(delta_mb, 1)
        HOLDER.rss_mb = round(rss_mb(), 1)

        HOLDER.torch_loaded = "torch" in sys.modules
        HOLDER.last_error = None
        HOLDER.refused = None
        if old is not None:
            HOLDER.swaps += 1
    return old


def load_initial(conn: Any, data_root: str | os.PathLike) -> ServingTarget:
    """Build the first store under the build lock. Raises TargetError (no pointer, not ready) or StoreNotReady-style memory refusal."""
    with BUILD_LOCK:
        if HOLDER.store is not None:
            return HOLDER.target  # type: ignore[return-value]
        target = read_target(conn, data_root)
        avail, need = mem_available_mb(), memory_needed_mb()
        if avail < need:
            HOLDER.refused = "memory_low"
            raise TargetError("memory_low", f"{avail} MB available, a store build needs {need} MB free first (the memory guard stops stage processes at 12 GB)")
        plog.event("store_building", set=target.set_id, snapshot=target.derived_label, mem_available_mb=avail)
        store, secs, delta = _build(target)
        _publish(target, store, secs, delta)
        plog.event("store_ready", set=target.set_id, snapshot=target.derived_label, build_s=HOLDER.build_s, rss_mb=HOLDER.rss_mb,
                   rss_delta_mb=HOLDER.rss_delta_mb, torch_loaded=HOLDER.torch_loaded, generation=HOLDER.generation)
        return target


def swap_to(target: ServingTarget) -> bool:
    """Build `target`'s store next to the serving one, then swap. False when refused (memory) or failed; the old store keeps serving."""
    with BUILD_LOCK:
        cur = HOLDER.target
        if cur is not None and cur.set_id == target.set_id and cur.derived_path == target.derived_path:
            return True
        avail, need = mem_available_mb(), memory_needed_mb()
        if avail < need:
            HOLDER.refused = "memory_low"
            plog.event("swap_refused", "warning", reason="memory_low", mem_available_mb=avail, needed_mb=need, to_set=target.set_id)
            return False
        HOLDER.swapping = True
        t0 = time.perf_counter()
        try:
            plog.event("swap_building", from_set=cur.set_id if cur else None, to_set=target.set_id, snapshot=target.derived_label)
            store, secs, delta = _build(target)
        except Exception as e:  # noqa: BLE001 - the old store keeps serving; the reason is logged
            HOLDER.last_error = "swap_failed"
            HOLDER.swapping = False
            plog.event("swap_failed", "error", to_set=target.set_id, error=type(e).__name__, detail=str(e)[:300])
            return False
        old = _publish(target, store, secs, delta)
        HOLDER.swapping = False
    built_s = time.perf_counter() - t0
    del old
    t1 = time.perf_counter()
    _trim()
    plog.event("swap_done", from_set=cur.set_id if cur else None, to_set=target.set_id, generation=HOLDER.generation,
               seconds=round(time.perf_counter() - t0, 2), build_s=round(built_s, 2), free_s=round(time.perf_counter() - t1, 2), rss_mb=round(rss_mb(), 1))
    return True


class Watcher(threading.Thread):
    """Poll the pointer every POLL_S seconds and wake at once on NOTIFY serving_changed; swap when the serving set (or its directory) changed."""

    def __init__(self, data_root: str | os.PathLike, poll_s: float = POLL_S):
        super().__init__(name="pointer-watcher", daemon=True)
        self.data_root, self.poll_s = data_root, poll_s
        self._halt = threading.Event()   # not `_stop`: threading.Thread has a private method of that name
        self._failed: tuple[int, Path] | None = None
        self._failed_at = 0.0
        self.checks = 0
        self.notifies = 0

    def stop(self) -> None:
        self._halt.set()

    def check(self, conn: Any) -> None:
        self.checks += 1
        target = read_target(conn, self.data_root)
        cur = HOLDER.target
        if cur is not None and cur.set_id == target.set_id and cur.derived_path == target.derived_path:
            return
        key = (target.set_id, target.derived_path)
        if self._failed == key and time.time() - self._failed_at < 600:
            return   # the same target failed to build a moment ago: do not rebuild 8 GB every poll
        if not swap_to(target) and HOLDER.last_error == "swap_failed":
            self._failed, self._failed_at = key, time.time()

    def run(self) -> None:
        while not self._halt.is_set():
            conn = None
            try:
                conn = connect(application_name="platform-models-watcher")
                conn.execute("LISTEN serving_changed")
                self.check(conn)    # a flip that happened while this connection was down
                while not self._halt.is_set():
                    got = False
                    for _ in conn.notifies(timeout=self.poll_s, stop_after=1):
                        got = True
                        self.notifies += 1
                    if got:
                        time.sleep(0.2)   # the trigger fires for 'previous' and 'serving' in one commit: collapse them
                    self.check(conn)
            except TargetError as e:
                HOLDER.last_error = e.code
                plog.event("watcher_target_error", "warning", code=e.code, detail=str(e)[:300])
                self._halt.wait(5.0)
            except Exception as e:  # noqa: BLE001 - a lost connection or a refused read: reconnect
                plog.event("watcher_error", "warning", error=type(e).__name__)
                self._halt.wait(5.0)
            finally:
                if conn is not None:
                    try:
                        conn.close()
                    except Exception:  # noqa: BLE001
                        pass
