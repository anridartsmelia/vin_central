"""In-process shims that let the UNMODIFIED demand-lab library run inside the merged app (native).

app.py calls `install()` once, right after `import demandlab.api` (and before the first request). Today there is one shim.

THE RESOLVER. The library resolves a VIN by an HTTP call to the Oracle (`demandlab.vinprice.estimate.resolve` -> `_ask_oracle(vin, base)` -> an HTTP GET to VIN_ORACLE_URL,
whose default is the address of the LIVE Oracle). Inside this app that call would be (a) a request to the live demo from a stage process, (b) a self call through the
gateway, which would be rejected for want of an assertion and could deadlock the threadpool. So the name `_ask_oracle` in that module is replaced with a function that
answers from the same place the router does: `platform_models.server.vin.resolver`, one query on `public.v_vehicle_profile_v1` through a pooled read-only connection.

    * the library file is untouched, so no fit key changes (the key hashes the module's SOURCE, not its attributes);
    * the shim answers in the shape the library reads: ({"profile": <Profile.to_dict()>}, None), (None, "not_found") for a VIN that is not in vin-central, and
      (None, "<ErrorType>: ...") when Postgres is unreachable, which sends the library to its frozen vin-central snapshot exactly as it does today when the Oracle is down;
    * it never opens a socket to an Oracle: VIN_ORACLE_URL is set to a closed local port in every stage environment (app.py), so a leak fails loudly, and a test makes
      `urllib.request.urlopen` raise while the library resolves a VIN;
    * it hands the library the profile as the Oracle did, INCLUDING a stale bid: the Lab's mounted routes are unchanged until the library follows the pointer itself, and the baseline requires their
      bodies to match. The bid-age guard lives in /m/vin (and in `server.vin.bid.strip_bid`, which the single max-bid function will call for every route).

Applied identically in every process that prices a car (the API and the estimate workers): the workers call `install()` too.
"""
from __future__ import annotations

import threading

_LOCK = threading.Lock()
_INSTALLED = False

#: Names a logging.LogRecord owns: passing one as `extra` makes the standard library raise KeyError ("Attempt to overwrite 'module' in LogRecord").
_LOGRECORD_ATTRS = {"module", "name", "msg", "args", "levelname", "levelno", "pathname", "filename", "lineno", "funcName", "created", "msecs", "relativeCreated",
                    "thread", "threadName", "processName", "process", "exc_info", "exc_text", "stack_info", "message", "asctime", "taskName"}


def _tolerate_reserved_log_fields() -> bool:
    """Make `platform_models.server.logging.event` rename a keyword that a LogRecord owns instead of crashing (idempotent).

    WHY IT IS HERE. app.py installs this package like so, right after `install()` returns:

        plog.event("compat_installed", module="platform_models.compat")

    and `event` hands its keywords to `Logger.log(extra=...)`, which refuses `module` (a LogRecord attribute): the app would die at startup the first time a compat package
    exists, which is now. The fix belongs in the server's logging files (rename the field in app.py, or have `event` prefix such names); this package does not own them and does not edit
    them, but it must not be the reason the app cannot start, so `install()` makes the function tolerant for the process. tests/vin/test_compat.py skips itself with a note once
    the defect is gone upstream; then delete this function and its call. Returns True when it wrapped, False when it already had.
    """
    from platform_models.server import logging as plog
    if getattr(plog.event, "__platform_tolerant__", False):
        return False
    original = plog.event

    def event(name, level="info", **fields):
        original(name, level, **{(f"field_{k}" if k in _LOGRECORD_ATTRS else k): v for k, v in fields.items()})
    event.__platform_tolerant__ = True        # type: ignore[attr-defined]
    event.__wrapped__ = original              # type: ignore[attr-defined]
    plog.event = event
    return True


def _ask_in_process(vin: str, base=None):
    """(response, None) when the VIN is in vin-central; (None, 'not_found') when it is not; (None, why) when the database cannot be read."""
    from platform_models.server.vin import resolver
    try:
        prof = resolver.resolve(vin)
    except Exception as e:  # noqa: BLE001 - the library falls back to its frozen snapshot, as it does when the Oracle is down
        return None, f"{type(e).__name__}: the platform database could not be read"
    if prof is None:
        return None, "not_found"
    return {"profile": prof.to_dict()}, None


def install() -> bool:
    """Replace `estimate._ask_oracle` (idempotent). True the first time, False when it was already installed."""
    global _INSTALLED
    from demandlab.vinprice import estimate
    _tolerate_reserved_log_fields()
    with _LOCK:
        if not hasattr(estimate, "_ask_oracle"):
            raise RuntimeError("demandlab.vinprice.estimate has no _ask_oracle: the library changed and this shim must be revisited")
        if getattr(estimate._ask_oracle, "__platform_shim__", False):
            _INSTALLED = True
            return False
        _ask_in_process.__platform_shim__ = True  # type: ignore[attr-defined]
        estimate._ask_oracle = _ask_in_process
        _INSTALLED = True
        return True


def installed() -> bool:
    return _INSTALLED
