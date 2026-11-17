"""Entry point of the Python API WITH the compute path:

    uvicorn platform_models.server.compute.asgi:app --host "$HOST" --port "$PORT" --workers 1

It builds the application exactly as platform_models.server.app does (create_app: startup assert, identity, the library's routes, cards, ops), then installs
the compute routes in front of the mounted library's per-car routes (compute.install). Nothing in app.py is edited: the integrator can instead add the two lines
described in the package docstring and keep `platform_models.server.app:app` as the entry point.

Like app.py, importing this module has no side effect; `app` is built on first access.
"""
from __future__ import annotations

_APP = None
#: attributes of a logging.LogRecord: passing one of them as an `extra` field raises KeyError ("Attempt to overwrite 'module' in LogRecord")
_RESERVED = frozenset({"name", "msg", "args", "levelname", "levelno", "pathname", "filename", "module", "exc_info", "exc_text", "stack_info", "lineno", "funcName",
                       "created", "msecs", "relativeCreated", "thread", "threadName", "processName", "process", "message", "asctime", "taskName"})


def _safe_events() -> None:
    """platform_models.server.logging.event(name, **fields) passes the fields as `extra`; a field named like a LogRecord attribute crashes the caller. app.py
    (not edited here) logs `module=` when platform_models.compat exists, which would stop the application from starting. The fields that collide are
    renamed (`module` -> `x_module`) so that a log line can never be the reason a process does not start. Idempotent."""
    from .. import logging as plog
    orig = plog.event
    if getattr(orig, "__safe_fields__", False):
        return

    def event(name, level="info", **fields):
        return orig(name, level, **{(f"x_{k}" if k in _RESERVED else k): v for k, v in fields.items()})

    event.__safe_fields__ = True      # type: ignore[attr-defined]
    plog.event = event


def create_app():
    from fastapi import Depends

    from .. import app as base
    from . import install

    _safe_events()
    app = base.create_app()
    install(app, [Depends(base.platform_gate)])
    return app


def __getattr__(name: str):
    global _APP
    if name == "app":
        if _APP is None:
            _APP = create_app()
        return _APP
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
