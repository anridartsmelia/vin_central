"""The platform's Python API: ONE FastAPI process on :8199 (stage) that mounts the demand-lab routes unchanged.

    uvicorn platform_models.server.app:app --host "$HOST" --port "$PORT" --workers 1        (deploy/services.yaml, service `models`)

What this module does, in order (everything that can stop a boot stops it BEFORE the port is bound, with exit code 78 and key NAMES only):

 1. environment: VINPRICE_WARM is forced to 0 (the API never warms fits; the warm job does); on stage VIN_ORACLE_URL must not name the live Oracle
    (8110) and defaults to a closed local port, so any leak fails loudly instead of reaching the live demo;
 2. platform_models.startup_assert.enforce(): the library must be the staged copy and its data directory the stage data root;
 3. configuration: PYTHON_TRUSTED_KEYS (public keys only; at most two), DATABASE_URL_MODELS; ASSERTION_PRIVATE_KEY and JWT_SECRET must NOT be present;
    on stage the bind address must be loopback and the role must be api or estimate;
 4. the application: error envelope for every non-2xx answer, request ids and one JSON log line per request, credentials stripped, body limit,
    the routers (readiness without an assertion; cards, ops and the library under /m with the identity guard), the alias table for /m/lab;
 5. lifespan: a background thread builds the demand-lab store from the registry's SERVING set under a lock (/readyz is false until it is built) and a
    watcher thread follows the pointer (hotswap.py).

Importing this module has no side effect: `app` is built on first access (module __getattr__), so tests import `create_app` and uvicorn gets `app`.

Optional pieces other packages add, discovered by name and mounted if present (no edit of this file needed):
    platform_models.server.vin exposes `router`; mounted at /m/vin with the same guard
    platform_models.compat exposes `install()`: replaces estimate.resolve in-process; called once after the library is imported
"""
from __future__ import annotations

import importlib
import importlib.util
import os
import sys
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass

from fastapi import Depends, FastAPI, Request

from . import hotswap, identity, limits, readiness   # light: no demand-lab import happens here

# --------------------------------------------------------------------------------------------------------------------------- 1. environment
_LOOPBACK = ("127.0.0.1", "localhost", "::1")
_CLOSED_ORACLE = "http://127.0.0.1:9"
_LIVE_ORACLE_PORT = 8110


def _fail(message: str) -> "SystemExit":
    import json
    print(json.dumps({"event": "startup_refused", "level": "error", "msg": message}), file=sys.stderr, flush=True)
    return SystemExit(78)


def _prepare_environment(env: "os._Environ[str] | dict") -> None:
    from urllib.parse import urlparse
    env["VINPRICE_WARM"] = "0"                                  # the API never loads or fits price models on its own (warms; a later library change removes it)
    stage = env.get("VIN_STAGE") == "1"
    url = env.get("VIN_ORACLE_URL")
    if stage:
        if not url:
            env["VIN_ORACLE_URL"] = _CLOSED_ORACLE
        else:
            try:
                port = urlparse(url).port
            except ValueError:
                port = None
            if port == _LIVE_ORACLE_PORT:
                raise _fail("VIN_ORACLE_URL names the live Oracle port 8110; a stage process must point it at a closed local port")


# --------------------------------------------------------------------------------------------------------------------------- 3. configuration
@dataclass
class Config:
    stage: bool
    role: str | None
    data_root: str


def load_config(env=None) -> Config:
    from platform_models import startup_assert
    env = os.environ if env is None else env
    try:
        identity.refuse_forbidden_secrets(env)
        identity.KEYRING.keys = identity.parse_trusted_keys(env.get("PYTHON_TRUSTED_KEYS"))
        if not env.get("DATABASE_URL_MODELS"):
            raise identity.ConfigError("DATABASE_URL_MODELS is missing (the DSN of role vin_models)")
        stage = env.get("VIN_STAGE") == "1"
        role = env.get("VIN_PLATFORM_ROLE")
        if stage and role not in ("api", "estimate"):
            raise identity.ConfigError("VIN_PLATFORM_ROLE must be api or estimate on stage (the watchdog and the memory guard key on it)")
        host = env.get("HOST")
        if stage and host and host not in _LOOPBACK:
            raise identity.ConfigError("HOST must be a loopback address on stage (the Python API is never reachable from the network)")
        limits.LIMITER = limits.ClassLimiter.from_env(env)
    except (identity.ConfigError, ValueError) as e:
        raise _fail(str(e)) from None
    _, stage_data = startup_assert.roots()
    data_root = os.path.realpath(env.get("DATA_ROOT") or stage_data)
    if stage and data_root != stage_data:
        raise _fail("DATA_ROOT does not resolve to the stage data root")
    return Config(stage=stage, role=role, data_root=data_root)


# --------------------------------------------------------------------------------------------------------------------------- 4. the application
def _install_error_handlers(app) -> None:
    import re

    import psycopg
    from fastapi.exceptions import RequestValidationError
    from fastapi.responses import JSONResponse
    from starlette.exceptions import HTTPException as StarletteHTTPException

    from . import hotswap
    from . import logging as plog
    from .identity import ApiError, error_body

    def rid_of(request) -> str:
        return (request.scope.get("platform") or {}).get("rid") or plog.new_request_id()

    def respond(request, status, code, message, *, params=None, details=None, retry_after_s=None, headers=None) -> JSONResponse:
        rid = rid_of(request)
        h = dict(headers or {})
        h["X-Request-Id"] = rid
        if retry_after_s is not None:
            h["Retry-After"] = str(int(retry_after_s))
        return JSONResponse(error_body(status, code, message, rid, params=params, details=details, retry_after_s=retry_after_s), status_code=status, headers=h)

    @app.exception_handler(ApiError)
    async def _api_error(request, exc: ApiError):
        return respond(request, exc.status, exc.code, exc.message, params=exc.params, details=exc.details, retry_after_s=exc.retry_after_s,
                       headers=exc.headers)

    @app.exception_handler(hotswap.StoreNotReady)
    async def _not_ready(request, exc):
        return respond(request, 503, "models_unavailable", "The price models are not ready yet.")

    @app.exception_handler(psycopg.OperationalError)
    async def _db_down(request, exc):
        plog.event("db_unavailable", "warning", rid=rid_of(request), error=type(exc).__name__)
        return respond(request, 503, "db_unavailable", "The database is not reachable right now.")

    _EARLIEST = re.compile(r"earliest date this page prices for is (\d{4}-\d{2}-\d{2})")

    @app.exception_handler(StarletteHTTPException)
    async def _http(request, exc: StarletteHTTPException):
        status, detail = exc.status_code, exc.detail if isinstance(exc.detail, str) else "Request refused."
        if status == 404:
            return respond(request, 404, "not_found", "We could not find that." if detail in ("Not Found", "") else detail, headers=exc.headers)
        if status == 422:      # the library's own refusals of an as_of (demandlab.api._vp_as_of)
            low = detail.lower()
            if "is not a date" in low:
                return respond(request, 422, "as_of_invalid", "as_of must be a date, YYYY-MM-DD.", details=[{"field": "as_of", "issue": "as_of_invalid"}])
            if "falls inside the data" in low:
                m = _EARLIEST.search(detail)
                return respond(request, 422, "as_of_before_data", "as_of falls inside the data; the page prices from a later date.",
                               params={"earliest": m.group(1)} if m else None, details=[{"field": "as_of", "issue": "as_of_before_data"}])
            return respond(request, 422, "validation_failed", detail[:300])
        if status == 400:
            return respond(request, 400, "bad_request", detail[:300])
        if status == 405:
            return respond(request, 405, "bad_request", "That method is not allowed here.", headers=exc.headers)
        if status == 413:
            return respond(request, 413, "payload_too_large", "The request body is too large.")
        if status >= 500:
            return respond(request, status, "internal_error", "Something went wrong on our side.")
        return respond(request, status, "bad_request", detail[:300], headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def _validation(request, exc: RequestValidationError):
        details, parts = [], []
        for e in exc.errors()[:20]:
            loc = [str(x) for x in e.get("loc", ())]
            field = ".".join(loc[1:] if len(loc) > 1 else loc) or "request"
            issue = re.sub(r"[^a-z0-9_]", "_", str(e.get("type", "invalid")).lower())
            issue = issue if re.match(r"^[a-z][a-z0-9_]{1,47}$", issue) else "invalid"
            msg = str(e.get("msg", "Invalid value"))[:160]
            details.append({"field": field, "issue": issue, "message": msg})
            parts.append(f"{field}: {msg}")
        return respond(request, 422, "validation_failed", "Invalid request: " + "; ".join(parts)[:280], details=details)

    @app.exception_handler(Exception)
    async def _crash(request, exc: Exception):
        import logging as std     # the trace goes to the log, never to the caller
        std.getLogger("platform.models").error("unhandled", exc_info=(type(exc), exc, exc.__traceback__),
                                               extra={"event": "unhandled", "rid": rid_of(request), "error": type(exc).__name__})
        return respond(request, 500, "internal_error", "Something went wrong on our side.")


class BodyLimitMiddleware:
    """1 MB per request body (docs/contracts/identity-assertion.md: 413 payload_too_large). Nest enforces it first; this is defence in depth."""

    LIMIT = 1_048_576

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        from . import logging as plog
        from .identity import error_body
        import json

        def too_large():
            rid = (scope.get("platform") or {}).get("rid") or plog.new_request_id()
            body = json.dumps(error_body(413, "payload_too_large", "The request body is too large.", rid)).encode()
            return rid, body

        started = {"v": False}

        async def send_tracking(message):
            if message["type"] == "http.response.start":
                started["v"] = True
            await send(message)

        declared = None
        for k, v in scope.get("headers") or []:
            if k == b"content-length":
                try:
                    declared = int(v)
                except ValueError:
                    declared = None
        if declared is not None and declared > self.LIMIT:
            rid, body = too_large()
            await send_tracking({"type": "http.response.start", "status": 413,
                                 "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
            await send_tracking({"type": "http.response.body", "body": body})
            return

        seen = {"n": 0}

        class _TooLarge(Exception):
            pass

        async def counting_receive():
            msg = await receive()
            if msg["type"] == "http.request":
                seen["n"] += len(msg.get("body", b""))
                if seen["n"] > self.LIMIT:
                    raise _TooLarge()
            return msg

        try:
            await self.app(scope, counting_receive, send_tracking)
        except _TooLarge:
            if not started["v"]:
                rid, body = too_large()
                await send_tracking({"type": "http.response.start", "status": 413,
                                     "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
                await send_tracking({"type": "http.response.body", "body": body})


def _facts_headers(policy, request, today=None) -> list[tuple[bytes, bytes]]:
    """X-Snapshot-Set-Id, X-Snapshot, X-Data-As-Of, X-As-Of, X-Served-From for a number-bearing answer (docs/contracts/answer-contract.md section 2)."""
    import datetime as dt
    import re

    from . import hotswap
    h = hotswap.HOLDER
    out: list[tuple[bytes, bytes]] = []
    if h.target is not None:
        out.append((b"x-snapshot-set-id", str(h.target.set_id).encode()))
        out.append((b"x-snapshot", h.target.derived_label.encode("latin-1", "replace")))
    asof = str(((h.store or {}).get("manifest") or {}).get("asof") or "")[:10]
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", asof):
        out.append((b"x-data-as-of", asof.encode()))
    if policy.as_of != "none":
        val = (request.query_params.get(policy.as_of) or "").strip()[:10]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", val):
            val = asof if policy.as_of_default == "snapshot" else (today or dt.datetime.now(dt.timezone.utc).date()).isoformat()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", val or ""):
            out.append((b"x-as-of", val.encode()))
    out.append((b"x-served-from", b"computed"))
    return out


async def platform_gate(request: Request, ident: identity.Identity = Depends(identity.guard)):
    """The dependency every guarded router carries: the assertion and the policy (identity.guard), then readiness, then the class limit."""
    ctx = request.scope["platform"]
    policy = ctx["policy"]
    if policy.needs_store and not readiness.is_ready():
        raise identity.ApiError(503, "models_unavailable", "The price models are not ready yet.", reason="store not loaded")
    try:
        token = limits.LIMITER.acquire(policy.cls)
    except limits.RouteClassFull as e:
        raise identity.ApiError(429, "route_class_full", "The service is busy with other requests of this kind.",
                                retry_after_s=e.retry_after_s, reason=f"class {e.cls} at {e.limit}") from None
    if policy.answer == "number":
        ctx["facts_headers"] = _facts_headers(policy, request)
        ctx["served_from"] = "computed"
    try:
        yield ident
    finally:
        limits.LIMITER.release(token)


def _apply_compat() -> None:
    from . import logging as plog
    if importlib.util.find_spec("platform_models.compat") is None:
        return
    mod = importlib.import_module("platform_models.compat")
    install = getattr(mod, "install", None)
    if callable(install):
        install()
        # Was `module=`, a reserved logging.LogRecord attribute: the KeyError stopped the app at start as soon as the compat package existed
        plog.event("compat_installed", compat_module="platform_models.compat")


def create_app():
    """Build the application (see the module docstring for the order). Exits with code 78 when the configuration must not run."""
    _prepare_environment(os.environ)
    from platform_models import startup_assert
    cfg = load_config()
    startup_assert.enforce(**({} if cfg.stage else {"releases": os.environ.get("PLATFORM_RELEASES_ROOT"), "data": os.environ.get("DATA_ROOT")}))

    from . import cards, legacy_mount, ops
    from . import logging as plog

    plog.setup()
    import demandlab.api as legacy_api   # imports the library (VINPRICE_WARM is 0, so no warm-up thread starts)
    hotswap.install(legacy_api)
    _apply_compat()

    @asynccontextmanager
    async def lifespan(app):
        plog.event("starting", pid=os.getpid(), role=cfg.role, stage=cfg.stage, kids=sorted(identity.KEYRING.keys), data_root=cfg.data_root,
                   limits=limits.LIMITER.snapshot(), python=sys.version.split()[0],
                   oracle_url_host=os.environ.get("VIN_ORACLE_URL", "(library default)").split("//")[-1])
        readiness.start(cfg.data_root)
        try:
            yield
        finally:
            if readiness.STATE.watcher is not None:
                readiness.STATE.watcher.stop()

    app = FastAPI(title="platform-models", version="0.1.0", docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False, lifespan=lifespan)
    _install_error_handlers(app)

    gate = [Depends(platform_gate)]
    app.include_router(readiness.router)                                   # /livez, /readyz: no assertion
    app.include_router(cards.router, prefix="/m", dependencies=gate)
    app.include_router(ops.router, prefix="/m/ops", dependencies=gate)
    mount = legacy_mount.mount(app, gate)
    if importlib.util.find_spec("platform_models.server.vin") is not None:
        vin = importlib.import_module("platform_models.server.vin")
        router = getattr(vin, "router", None)
        if router is None:
            raise _fail("platform_models.server.vin exists but exposes no `router`")
        app.include_router(router, prefix="/m/vin", dependencies=gate)
        plog.event("vin_router_mounted")
    # The compute path: the two per-car routes through the cache, the job queue and the 202 contract, in front of the library's own.
    # Discovered by name like the vin router; install() is idempotent, so platform_models.server.compute.asgi:app (the wrapper) stays valid.
    if importlib.util.find_spec("platform_models.server.compute") is not None:
        from .compute import install as install_compute
        install_compute(app, gate)

    # middleware: the LAST one added is the OUTERMOST. Order at runtime: request context (id, log) -> body limit -> credentials stripped -> alias -> plain words -> routes
    from .plain_words import PlainWordsMiddleware
    app.add_middleware(PlainWordsMiddleware)                               # innermost: plain names + Georgian event fields on /m/lab answers
    app.add_middleware(legacy_mount.AliasMiddleware, table=mount.alias)
    app.add_middleware(identity.StripCredentialsMiddleware)
    app.add_middleware(BodyLimitMiddleware)
    app.add_middleware(plog.RequestContextMiddleware)
    app.state.config = cfg
    app.state.legacy_mount = mount
    app.state.started_at = time.time()
    return app


_APP = None


def __getattr__(name: str):
    global _APP
    if name == "app":
        if _APP is None:
            _APP = create_app()
        return _APP
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
