"""/livez, /readyz and the store built at startup.

    GET /livez   200 {"status":"live"} while the process runs. No assertion, no data.
    GET /readyz  200 {"status":"ready", ...} once the demand-lab store is loaded; 503 {"status":"not_ready", "reason": <code>} before.

Both answer ANY caller on the pod or host network without an assertion (kubelet probes arrive on the pod IP, not on loopback) and return
STATUS ONLY: a state word, a reason code, a generation counter and the clock skew measured on the last assertion. Never a snapshot,
a number, a path or a user. The gateway never routes to them (route-policy.json, not_exposed).

The store is built by a background thread started in the application's lifespan, under hotswap.BUILD_LOCK, so the process listens at once
(liveness) while /readyz stays false and every route that needs the store answers 503 models_unavailable. The reason codes:

    starting            the thread has not started yet
    store_loading       the store is being built (the normal state for a few seconds after a start)
    db_unavailable      Postgres cannot be reached as role vin_models
    pointer_missing     models.pointer has no 'serving' row
    pointer_incomplete  the serving set has no derived directory
    derived_not_ready   the derived directory has no backtest cells
    path_outside_data_root
    memory_low          MemAvailable is below what a build needs; the build waits (the memory guard would stop it otherwise)
    store_failed        building the store raised; retried with backoff
"""
from __future__ import annotations

import threading
import time

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from . import hotswap, identity
from . import logging as plog

router = APIRouter()


class State:
    def __init__(self) -> None:
        self.state = "starting"      # starting | loading | ready
        self.reason: str | None = "starting"
        self.started_at = time.time()
        self.ready_at: float | None = None
        self.attempts = 0
        self.thread: threading.Thread | None = None
        self.watcher: hotswap.Watcher | None = None


STATE = State()


def is_ready() -> bool:
    return hotswap.HOLDER.store is not None


def _loop(data_root: str, backoff: tuple[float, float] = (3.0, 30.0)) -> None:
    delay = backoff[0]
    STATE.state, STATE.reason = "loading", "store_loading"
    while True:
        STATE.attempts += 1
        conn = None
        try:
            conn = hotswap.connect(application_name="platform-models-startup")
            hotswap.load_initial(conn, data_root)
            STATE.state, STATE.reason, STATE.ready_at = "ready", None, time.time()
            break
        except hotswap.TargetError as e:
            STATE.reason = e.code
            plog.event("store_waiting", "warning", code=e.code, detail=str(e)[:300], attempt=STATE.attempts)
        except Exception as e:  # noqa: BLE001 - classified by type, the message may name a host and must not reach /readyz
            name = type(e).__name__
            STATE.reason = "db_unavailable" if name in ("OperationalError", "InterfaceError", "RegistryError") else "store_failed"
            plog.event("store_failed", "error", error=name, code=STATE.reason, detail=str(e)[:300], attempt=STATE.attempts)
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass
        time.sleep(delay)
        delay = min(backoff[1], delay * 1.7)
    STATE.watcher = hotswap.Watcher(data_root)
    STATE.watcher.start()


def start(data_root: str) -> threading.Thread:
    """Start the loading thread (idempotent). Called from the lifespan, never at import time."""
    if STATE.thread is not None and STATE.thread.is_alive():
        return STATE.thread
    t = threading.Thread(target=_loop, args=(data_root,), name="store-loader", daemon=True)
    STATE.thread = t
    t.start()
    return t


def status_body() -> dict:
    h = hotswap.HOLDER
    ready = is_ready()
    body: dict = {"status": "ready" if ready else "not_ready",
                  "state": ("swapping" if h.swapping else "ready") if ready else STATE.state,
                  "reason": None if ready else (STATE.reason or "starting"),
                  "store_generation": h.generation,
                  "last_assertion_skew_s": None if identity.LastSkew.value is None else round(identity.LastSkew.value, 3)}
    return body


@router.get("/livez", include_in_schema=False)
async def livez() -> dict:
    return {"status": "live"}


@router.get("/readyz", include_in_schema=False)
async def readyz():
    body = status_body()
    return JSONResponse(body, status_code=200 if body["status"] == "ready" else 503)
