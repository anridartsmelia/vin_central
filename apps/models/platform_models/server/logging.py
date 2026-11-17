"""JSON logging and request ids for the Python API.

One log line per request, as a JSON object (observability):

    {"ts", "level", "event": "request", "rid", "user", "role", "route", "method", "status", "ms", "served_from", "job", "snapshot_set_id"}

`rid` is the request id the gateway minted (X-Request-Id). A request that arrives without a valid one gets a fresh UUID, so a log line
and a response header always have one. Nothing secret is ever logged: not the assertion, not a cookie, not a query string (the route
TEMPLATE is logged, never the raw path, because a VIN is a path parameter of the new routes and the audit log, not this one, records VIN reads).

This module is named `logging` on purpose (the plan names it); inside the package it is imported as `from . import logging as plog`, and it
imports the standard library's `logging` by absolute import.
"""
from __future__ import annotations

import datetime as _dt
import json
import logging as _std
import re
import sys
import time
import uuid
from typing import Any, Awaitable, Callable

REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
_REQUEST_ID_HEADER = b"x-request-id"

_SKIP = {"name", "msg", "args", "levelname", "levelno", "pathname", "filename", "module", "exc_info", "exc_text", "stack_info", "lineno",
         "funcName", "created", "msecs", "relativeCreated", "thread", "threadName", "processName", "process", "taskName", "message"}


def new_request_id() -> str:
    return str(uuid.uuid4())


def valid_request_id(value: str | None) -> bool:
    return bool(value) and bool(REQUEST_ID_RE.match(value))


class JsonFormatter(_std.Formatter):
    """One JSON object per line; extra fields passed as `extra={...}` become keys."""

    def format(self, record: _std.LogRecord) -> str:
        doc: dict[str, Any] = {
            "ts": _dt.datetime.fromtimestamp(record.created, _dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "level": record.levelname.lower(),
            "logger": record.name,
        }
        msg = record.getMessage()
        if "event" not in record.__dict__:
            doc["event"] = "log"
        doc["msg"] = msg
        for k, v in record.__dict__.items():
            if k not in _SKIP and not k.startswith("_"):
                doc[k] = v
        if record.exc_info and record.exc_info[0] is not None:
            doc["exc"] = record.exc_info[0].__name__
            doc["trace"] = self.formatException(record.exc_info)
        return json.dumps(doc, default=str, ensure_ascii=False, separators=(",", ":"))


_CONFIGURED = False


def setup(level: str | None = None) -> None:
    """JSON lines on stdout for the root logger and uvicorn's; uvicorn's access log is replaced by the request line below."""
    global _CONFIGURED
    import os
    lvl = getattr(_std, (level or os.environ.get("LOG_LEVEL") or "INFO").upper(), _std.INFO)
    root = _std.getLogger()
    if not _CONFIGURED:
        for h in list(root.handlers):
            root.removeHandler(h)
        h = _std.StreamHandler(sys.stdout)
        h.setFormatter(JsonFormatter())
        root.addHandler(h)
        for name in ("uvicorn", "uvicorn.error", "uvicorn.asgi"):
            lg = _std.getLogger(name)
            lg.handlers = []
            lg.propagate = True
        acc = _std.getLogger("uvicorn.access")
        acc.handlers = []
        acc.propagate = False
        acc.disabled = True
        _CONFIGURED = True
    root.setLevel(lvl)


def event(name: str, level: str = "info", **fields: Any) -> None:
    """A structured non-request log line: event('store_ready', rss_mb=8123)."""
    _std.getLogger("platform.models").log(getattr(_std, level.upper(), _std.INFO), name, extra={"event": name, **fields})


def rid_of(scope: dict) -> str:
    return (scope.get("platform") or {}).get("rid") or "-"


class RequestContextMiddleware:
    """Pure ASGI (no BaseHTTPMiddleware: it would buffer and break streaming). For every HTTP request:

    - fixes the request id (a valid X-Request-Id is kept, anything else is replaced) and puts a mutable context dict in
      scope['platform'] that the guard and the handlers fill (user, role, policy, served_from, job);
    - adds X-Request-Id and X-Content-Type-Options to EVERY response;
    - writes the access line when the response has been sent.
    """

    def __init__(self, app: Callable[..., Awaitable[None]]):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        rid = None
        for k, v in scope.get("headers") or []:
            if k == _REQUEST_ID_HEADER:
                cand = v.decode("latin-1")
                rid = cand if valid_request_id(cand) else None
                break
        rid = rid or new_request_id()
        ctx: dict[str, Any] = {"rid": rid, "user": None, "role": None, "policy": None, "served_from": None, "job": None, "t0": time.perf_counter(),
                               "status": None}
        scope["platform"] = ctx

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                ctx["status"] = message["status"]
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() not in (b"x-request-id",)]
                headers.append((b"x-request-id", rid.encode()))
                if not any(k.lower() == b"x-content-type-options" for k, _ in headers):
                    headers.append((b"x-content-type-options", b"nosniff"))
                if message["status"] == 200:     # the snapshot facts ride only on answers, never on errors
                    for k, v in ctx.get("facts_headers") or []:
                        headers.append((k, v))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            self._log(scope, ctx)

    @staticmethod
    def _log(scope, ctx) -> None:
        from . import hotswap  # lazy: hotswap imports psycopg
        policy = ctx.get("policy")
        route = scope.get("route")
        template = policy.path if policy is not None else (getattr(route, "path", None) or "(no route)")
        ms = (time.perf_counter() - ctx["t0"]) * 1000.0
        status = ctx.get("status") or 500
        try:
            snap = hotswap.HOLDER.target.set_id if hotswap.HOLDER.target else None
        except Exception:  # noqa: BLE001
            snap = None
        _std.getLogger("platform.models").log(
            _std.WARNING if status >= 500 else _std.INFO, "request",
            extra={"event": "request", "rid": ctx["rid"], "user": ctx.get("user"), "role": ctx.get("role"), "route": template,
                   "method": scope.get("method"), "status": status, "ms": round(ms, 1), "served_from": ctx.get("served_from"),
                   "job": ctx.get("job"), "snapshot_set_id": snap})
