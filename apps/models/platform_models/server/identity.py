"""Who is calling: the ES256 verifier for X-Platform-Identity, the per-route policy table, the guard dependency and the error envelope.

The contract is docs/contracts/identity-assertion.md (sections 2.1 to 2.5) and docs/contracts/error-and-states.md (sections 1 and 2); this
module implements them and does not reopen them.

    Nest (the only door) signs a 60 s ES256 assertion per request;  this process holds ONLY public keys (PYTHON_TRUSTED_KEYS),
    so it can never mint a user, and it refuses to start when it finds a private key or JWT_SECRET in its environment.

The verifier runs the checks in the contract's order and answers with the error envelope. `assertion_invalid` never says which check failed
(the reason goes to the log with the request id); the token is never echoed or logged.

    1 header present, one value                         missing  -> 401 assertion_missing
    2 JOSE header: alg ES256, typ JWT, kid in the trusted set, no crit/jku/jwk/x5u/x5c, no other member   -> 401 assertion_invalid
    3 signature verifies with that kid's public key                                                       -> 401 assertion_invalid
    4 iss == vin-nest, aud == vin-models                                                                  -> 401 assertion_invalid
    5 exp not past (5 s leeway)  -> assertion_expired;  iat not > 5 s ahead;  exp - iat == 60             -> 401 assertion_invalid
    6 claim kid == header kid; role one of three; scopes a non-empty subset of the role's set; the claim set is exactly the contracted one
    7 rid == the X-Request-Id header of the request
    8 the route's scope is in scopes and the role is allowed by the route -> else 403 forbidden_role (and WARN policy_drift)

Cookies, Authorization and X-Service-Token headers are removed before routing (StripCredentialsMiddleware): no handler ever sees them.

The POLICY table below is the Python side of docs/contracts/route-policy.json (the gateway table in Nest is the authority; this is defence
in depth and must say the same: tests/server/test_policy.py compares the two).
"""
from __future__ import annotations

import base64
import binascii
import json
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Mapping

from fastapi import Request

from . import logging as plog

# ---------------------------------------------------------------------------------------------------------------- constants
ISSUER = "vin-nest"
AUDIENCE = "vin-models"
LEEWAY_S = 5
LIFETIME_S = 60
MAX_TOKEN_BYTES = 4096
MAX_KEYS = 2
KID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{2,31}$")
SUB_RE = re.compile(r"^[0-9]{1,18}$")

ROLE_SCOPES: dict[str, frozenset[str]] = {
    "expert": frozenset({"models:read", "vin:read"}),
    "admin": frozenset({"models:read", "vin:read", "ops:read"}),
    "superadmin": frozenset({"models:read", "vin:read", "ops:read", "ops:run"}),
}
ROLE_SETS: dict[str, frozenset[str]] = {
    "all": frozenset({"superadmin", "admin", "expert"}),
    "admin_up": frozenset({"superadmin", "admin"}),
    "superadmin": frozenset({"superadmin"}),
}
_HEADER_KEYS = frozenset({"alg", "typ", "kid"})
_CLAIM_KEYS = frozenset({"iss", "aud", "sub", "email", "role", "scopes", "rid", "iat", "exp", "kid"})
CREDENTIAL_HEADERS = (b"cookie", b"authorization", b"x-service-token", b"x-worker-token", b"proxy-authorization")
#: secrets this process must never hold (docs/contracts: "which service may hold which secret")
FORBIDDEN_ENV = ("ASSERTION_PRIVATE_KEY", "JWT_SECRET")


class ConfigError(Exception):
    """The process is configured in a way that must not run (exit code 78 in app.py). Messages name keys, never values."""


# ---------------------------------------------------------------------------------------------------------------- error envelope
_REASON = {400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 413: "Payload Too Large",
           422: "Unprocessable Entity", 429: "Too Many Requests", 500: "Internal Server Error", 502: "Bad Gateway",
           503: "Service Unavailable", 504: "Gateway Timeout"}


class ApiError(Exception):
    """Raised anywhere in a request; rendered by app.py into the one error body (schemas/error.schema.json)."""

    def __init__(self, status: int, code: str, message: str, *, params: dict | None = None, details: list | None = None,
                 retry_after_s: int | None = None, headers: Mapping[str, str] | None = None, reason: str | None = None):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message
        self.params, self.details, self.retry_after_s = params, details, retry_after_s
        self.headers = dict(headers or {})
        self.reason = reason  # for the log only; never sent


def error_body(status: int, code: str, message: str, rid: str, *, params: dict | None = None, details: list | None = None,
               retry_after_s: int | None = None) -> dict:
    body: dict[str, Any] = {"statusCode": status, "error": _REASON.get(status, "Error"), "message": message, "code": code, "rid": rid}
    if retry_after_s is not None:
        body["retry_after_s"] = int(retry_after_s)
    if params:
        body["params"] = params
    if details:
        body["details"] = details
    return body


# ---------------------------------------------------------------------------------------------------------------- policy table
@dataclass(frozen=True)
class RoutePolicy:
    id: str
    method: str
    path: str            # the public template, as the gateway and route-policy.json write it ('/m/lab/meta', '/m/vin/{vin}')
    roles: frozenset
    scope: str
    cls: str             # light | heavy | ops
    answer: str          # number | status | catalog | html
    needs_store: bool = False   # the route reads the demand-lab store: 503 models_unavailable until /readyz is true
    as_of: str = "none"         # the query parameter that carries the pricing date ('asof' | 'as_of'), or 'none'
    as_of_default: str = ""     # 'snapshot' (the data as-of) or 'today' when the parameter is absent


def _p(rid, method, path, roles, scope, cls, answer, store=False, as_of="none", as_of_default="") -> RoutePolicy:
    return RoutePolicy(rid, method, path, ROLE_SETS[roles], scope, cls, answer, store, as_of, as_of_default)


POLICY: tuple[RoutePolicy, ...] = (
    _p("lab.meta", "GET", "/m/lab/meta", "all", "models:read", "light", "status", True),
    _p("lab.series", "GET", "/m/lab/series", "all", "models:read", "light", "number", True),
    _p("lab.replay", "GET", "/m/lab/replay", "all", "models:read", "light", "number", True),
    _p("lab.ai_evidence", "GET", "/m/lab/ai/evidence", "all", "models:read", "light", "number", True),
    _p("lab.leaderboard", "GET", "/m/lab/leaderboard", "all", "models:read", "light", "number", True),
    _p("lab.horizon", "GET", "/m/lab/horizon", "all", "models:read", "light", "number", True),
    _p("lab.regime", "GET", "/m/lab/regime", "all", "models:read", "light", "number", True),
    _p("lab.targets", "GET", "/m/lab/targets", "all", "models:read", "light", "status", True),
    _p("lab.price_units", "GET", "/m/lab/price/units", "all", "models:read", "light", "catalog", True),
    _p("lab.price", "GET", "/m/lab/price", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.explain", "GET", "/m/lab/explain", "all", "models:read", "light", "number", True),
    _p("lab.duration", "GET", "/m/lab/duration", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.maxbid", "GET", "/m/lab/maxbid", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.gauge", "GET", "/m/lab/gauge", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.pressure", "GET", "/m/lab/pressure", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.events", "GET", "/m/lab/events", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.emerging", "GET", "/m/lab/emerging", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.emerging_matrix", "GET", "/m/lab/emerging/matrix", "all", "models:read", "light", "number", True, "asof", "snapshot"),
    _p("lab.forward", "GET", "/m/lab/forward", "all", "models:read", "light", "number", True),
    _p("lab.policy", "GET", "/m/lab/policy", "all", "models:read", "light", "status", True),
    _p("lab.pricetime", "GET", "/m/lab/pricetime", "all", "models:read", "light", "number", True),
    _p("lab.health", "GET", "/m/lab/health", "all", "models:read", "light", "status", True),
    _p("lab.vinprice", "GET", "/m/lab/vinprice", "all", "vin:read", "heavy", "number", True, "as_of", "today"),
    _p("lab.vinprice_estimate", "GET", "/m/lab/vinprice/estimate", "all", "models:read", "heavy", "number", True, "as_of", "today"),
    _p("lab.vinprice_leaderboard", "GET", "/m/lab/vinprice/leaderboard", "all", "models:read", "light", "number", True),
    _p("lab.vinprice_meta", "GET", "/m/lab/vinprice/meta", "all", "models:read", "light", "status", True),
    _p("models.list", "GET", "/m/models", "all", "models:read", "light", "catalog", True),
    _p("models.card", "GET", "/m/models/{card_id}", "all", "models:read", "light", "catalog", True),
    _p("models.glossary", "GET", "/m/glossary", "all", "models:read", "light", "catalog", False),
    _p("models.freshness", "GET", "/m/freshness", "all", "models:read", "light", "status"),
    _p("vin.answer", "GET", "/m/vin/{vin}", "all", "vin:read", "heavy", "number", False, "as_of", "today"),
    _p("vin.profile", "GET", "/m/vin/{vin}/profile", "all", "vin:read", "light", "number"),
    _p("vin.prices", "GET", "/m/vin/{vin}/prices", "all", "vin:read", "heavy", "number", False, "as_of", "today"),
    _p("ops.monitor", "GET", "/m/ops/monitor", "admin_up", "ops:read", "ops", "status"),
    _p("ops.training", "GET", "/m/ops/training", "admin_up", "ops:read", "ops", "status"),
    _p("ops.outcomes_tags", "GET", "/m/ops/outcomes/tags", "admin_up", "ops:read", "ops", "status"),
    _p("ops.outcomes", "GET", "/m/ops/outcomes", "admin_up", "ops:read", "ops", "number"),
    _p("ops.policy", "GET", "/m/ops/policy", "admin_up", "ops:read", "ops", "status"),
    _p("ops.snapshots", "GET", "/m/ops/snapshots", "admin_up", "ops:read", "ops", "status"),
    _p("ops.runs", "GET", "/m/ops/runs", "admin_up", "ops:read", "ops", "status"),
    _p("ops.run", "GET", "/m/ops/runs/{run_id}", "admin_up", "ops:read", "ops", "status"),
    _p("ops.legacy_monitor", "GET", "/m/ops/legacy/", "admin_up", "ops:read", "ops", "html"),
    _p("ops.legacy_outcomes", "GET", "/m/ops/legacy/outcomes", "admin_up", "ops:read", "ops", "html"),
    _p("ops.enqueue", "POST", "/m/ops/jobs", "superadmin", "ops:run", "ops", "status"),
    _p("ops.promote", "POST", "/m/ops/promote", "superadmin", "ops:run", "ops", "status"),
    _p("ops.rollback", "POST", "/m/ops/rollback", "superadmin", "ops:run", "ops", "status"),
)
BY_KEY: dict[tuple[str, str], RoutePolicy] = {(p.method, p.path): p for p in POLICY}
# the legacy page also answers without the trailing slash (no redirect: a redirect would drop the /api prefix the gateway strips)
BY_KEY[("GET", "/m/ops/legacy")] = BY_KEY[("GET", "/m/ops/legacy/")]

_LAB_MOUNT = "/m/lab/api/"


def public_path(route_path: str) -> str:
    """The library's routes are mounted at /m/lab/api/<x> and published as /m/lab/<x> (the alias table in legacy_mount.py)."""
    if route_path.startswith(_LAB_MOUNT):
        return "/m/lab/" + route_path[len(_LAB_MOUNT):]
    return route_path


def _template_regex(template: str) -> "re.Pattern[str]":
    segs = ["[^/]+" if (s.startswith("{") and s.endswith("}")) else re.escape(s) for s in template.split("/")]
    return re.compile("^" + "/".join(segs) + "$")


_TEMPLATED = [(p.method, _template_regex(p.path), p) for p in POLICY if "{" in p.path]


def policy_for(method: str, path: str) -> RoutePolicy | None:
    """The policy entry for a request: by the REQUEST PATH (the mounted form for the library's routes), never by a route object.

    FastAPI 0.143 keeps the included route's own path in scope['route'] (without the include prefix), so the template cannot be read from there;
    matching the real path against the table is also what makes the guard independent of how a router was mounted. `path` may be a template
    ('/m/models/{card_id}'), which matches itself."""
    method = method.upper()
    p = public_path(path)
    hit = BY_KEY.get((method, p))
    if hit is not None:
        return hit
    for m, rx, pol in _TEMPLATED:
        if m == method and rx.match(p):
            return pol
    return None


# ---------------------------------------------------------------------------------------------------------------- keys
def parse_trusted_keys(raw: str | None) -> dict[str, Any]:
    """PYTHON_TRUSTED_KEYS = kid:base64(SPKI PEM) pairs separated by commas -> {kid: EC P-256 public key}. Refuses more than two."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    if not raw or not raw.strip():
        raise ConfigError("PYTHON_TRUSTED_KEYS is missing or empty (the public key set of the assertion signer)")
    pairs = [p.strip() for p in raw.split(",") if p.strip()]
    if not pairs:
        raise ConfigError("PYTHON_TRUSTED_KEYS holds no key")
    if len(pairs) > MAX_KEYS:
        raise ConfigError(f"PYTHON_TRUSTED_KEYS holds {len(pairs)} keys; at most {MAX_KEYS} are accepted (two during a rotation)")
    keys: dict[str, Any] = {}
    for item in pairs:
        kid, sep, b64 = item.partition(":")
        if not sep or not KID_RE.match(kid):
            raise ConfigError("PYTHON_TRUSTED_KEYS has an entry that is not kid:base64 with a valid kid")
        if kid in keys:
            raise ConfigError(f"PYTHON_TRUSTED_KEYS names the key id {kid} twice")
        try:
            pem = base64.b64decode(b64, validate=True)
            key = serialization.load_pem_public_key(pem)
        except (binascii.Error, ValueError, TypeError) as e:
            raise ConfigError(f"PYTHON_TRUSTED_KEYS entry {kid}: not a base64 SPKI PEM public key ({type(e).__name__})") from None
        if not isinstance(key, ec.EllipticCurvePublicKey) or key.curve.name != "secp256r1":
            raise ConfigError(f"PYTHON_TRUSTED_KEYS entry {kid}: not an EC P-256 public key")
        keys[kid] = key
    if len(keys) == MAX_KEYS:
        plog.event("two_trusted_keys", "warning", kids=sorted(keys), note="a key rotation is in progress; remove the old key when it ends")
    return keys


def refuse_forbidden_secrets(environ: Mapping[str, str] | None = None) -> None:
    env = os.environ if environ is None else environ
    for k in FORBIDDEN_ENV:
        if env.get(k):
            raise ConfigError(f"{k} is set in this process's environment; the Python API holds only public keys and never receives it (plan section 3)")


# ---------------------------------------------------------------------------------------------------------------- the verifier
@dataclass(frozen=True)
class Identity:
    sub: str
    email: str
    role: str
    scopes: frozenset
    rid: str
    kid: str
    iat: int
    skew_s: float


class AssertionRejected(ApiError):
    """401 with one of the three assertion_* codes. `reason` goes to the log, never to the caller."""


_MESSAGES = {
    "assertion_missing": "The platform identity header is missing.",
    "assertion_invalid": "The platform identity is not valid.",
    "assertion_expired": "The platform identity has expired.",
}


def _reject(code: str, reason: str) -> AssertionRejected:
    return AssertionRejected(401, code, _MESSAGES[code], reason=reason)


def _b64url_json(part: str) -> Any:
    pad = "=" * (-len(part) % 4)
    return json.loads(base64.urlsafe_b64decode(part + pad))


class LastSkew:
    """The clock skew (now - iat) measured on the last verified assertion: reported by /readyz, read by /api/health/platform."""
    value: float | None = None
    at: float | None = None


def verify_assertion(token: str | None, request_id: str | None, keys: Mapping[str, Any], now: float | None = None) -> Identity:
    """The nine steps of identity-assertion.md section 2.2 (the ninth, attaching the user, is the caller's)."""
    import jwt  # PyJWT, in the lock on purpose

    now = time.time() if now is None else now
    if not token:
        raise _reject("assertion_missing", "no X-Platform-Identity header")
    if len(token.encode("latin-1", "replace")) > MAX_TOKEN_BYTES:
        raise _reject("assertion_invalid", "token too long")
    parts = token.split(".")
    if len(parts) != 3 or not all(parts):
        raise _reject("assertion_invalid", "not a compact JWS")
    try:
        header = _b64url_json(parts[0])
    except (ValueError, binascii.Error, UnicodeDecodeError):
        raise _reject("assertion_invalid", "header is not base64url JSON") from None
    if not isinstance(header, dict):
        raise _reject("assertion_invalid", "header is not an object")
    if header.get("alg") != "ES256":
        raise _reject("assertion_invalid", f"alg is not ES256 ({str(header.get('alg'))[:16]!r})")
    if header.get("typ") != "JWT":
        raise _reject("assertion_invalid", "typ is not JWT")
    if set(header) != _HEADER_KEYS:
        raise _reject("assertion_invalid", "header has members other than alg, typ, kid (crit, jku, jwk, x5u, x5c or another)")
    kid = header.get("kid")
    if not isinstance(kid, str) or kid not in keys:
        raise _reject("assertion_invalid", "kid is not in the trusted set")
    try:
        claims = jwt.decode(token, keys[kid], algorithms=["ES256"],
                            options={"verify_signature": True, "verify_exp": False, "verify_nbf": False, "verify_iat": False,
                                     "verify_aud": False, "verify_iss": False, "require": []})
    except jwt.PyJWTError as e:
        raise _reject("assertion_invalid", f"signature or structure: {type(e).__name__}") from None
    if not isinstance(claims, dict):
        raise _reject("assertion_invalid", "claims are not an object")
    if claims.get("iss") != ISSUER or claims.get("aud") != AUDIENCE:
        raise _reject("assertion_invalid", "iss or aud is wrong")
    if set(claims) != _CLAIM_KEYS:
        raise _reject("assertion_invalid", "the claim set is not exactly the contracted one")
    iat, exp = claims["iat"], claims["exp"]
    if type(iat) is not int or type(exp) is not int:
        raise _reject("assertion_invalid", "iat or exp is not an integer")
    if exp + LEEWAY_S < now:
        raise _reject("assertion_expired", f"expired {now - exp:.1f} s ago")
    if iat > now + LEEWAY_S:
        raise _reject("assertion_invalid", f"iat is {iat - now:.1f} s in the future")
    if exp - iat != LIFETIME_S:
        raise _reject("assertion_invalid", f"lifetime is {exp - iat} s, not {LIFETIME_S}")
    if claims["kid"] != kid:
        raise _reject("assertion_invalid", "claim kid differs from header kid")
    role = claims["role"]
    if not isinstance(role, str) or role not in ROLE_SCOPES:
        raise _reject("assertion_invalid", "role is not one of the three")
    scopes = claims["scopes"]
    if not isinstance(scopes, list) or not scopes or not all(isinstance(s, str) for s in scopes) or len(set(scopes)) != len(scopes):
        raise _reject("assertion_invalid", "scopes is not a non-empty list of distinct strings")
    if not set(scopes) <= ROLE_SCOPES[role]:
        raise _reject("assertion_invalid", "scopes exceed the role's scope set")
    sub, email, rid = claims["sub"], claims["email"], claims["rid"]
    if not isinstance(sub, str) or not SUB_RE.match(sub):
        raise _reject("assertion_invalid", "sub is not a decimal user id")
    if not isinstance(email, str) or not 3 <= len(email) <= 190:
        raise _reject("assertion_invalid", "email is not a string of 3 to 190 characters")
    if not isinstance(rid, str) or not plog.valid_request_id(rid):
        raise _reject("assertion_invalid", "rid is not a request id")
    if request_id is None or rid != request_id:
        raise _reject("assertion_invalid", "rid differs from the X-Request-Id header")
    skew = now - iat
    LastSkew.value, LastSkew.at = skew, now
    return Identity(sub=sub, email=email, role=role, scopes=frozenset(scopes), rid=rid, kid=kid, iat=iat, skew_s=skew)


# ---------------------------------------------------------------------------------------------------------------- middleware and guard
class StripCredentialsMiddleware:
    """Removes cookies, Authorization and service-token headers before routing: Python never reads them (identity-assertion.md 2.2 step 9)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            scope = dict(scope)
            scope["headers"] = [(k, v) for k, v in scope.get("headers") or [] if k.lower() not in CREDENTIAL_HEADERS]
        await self.app(scope, receive, send)


@dataclass
class Keyring:
    """The trusted public keys, set once at startup by app.py (tests set their own)."""
    keys: dict[str, Any] = field(default_factory=dict)


KEYRING = Keyring()


def _role_sentence(policy: RoutePolicy, role: str) -> str:
    wanted = " or ".join(sorted(policy.roles, key=lambda r: ("superadmin", "admin", "expert").index(r)))
    return f"Requires role: {wanted}. You are {role}."


async def guard(request: Request) -> Identity:
    """FastAPI dependency (one per router): the route must be in the policy table, the assertion must verify, the scope and the role must fit.

    Fails closed: a route that is not in POLICY answers 403, so a router added without a policy entry cannot be reached by accident."""
    ctx = request.scope.setdefault("platform", {})
    route_path = request.scope["path"]
    policy = policy_for(request.method, route_path)
    if policy is None:
        plog.event("policy_missing", "warning", rid=ctx.get("rid"), route=route_path, method=request.method)
        raise ApiError(403, "forbidden_role", "This route is not available.", reason="no policy entry")
    ctx["policy"] = policy
    headers = request.headers.getlist("x-platform-identity")
    if len(headers) > 1:
        err = _reject("assertion_invalid", "more than one X-Platform-Identity header")
        plog.event("assertion_rejected", "warning", rid=ctx.get("rid"), code=err.code, reason=err.reason, route=policy.path)
        raise err
    try:
        ident = verify_assertion(headers[0] if headers else None, request.headers.get("x-request-id"), KEYRING.keys)
    except AssertionRejected as err:
        plog.event("assertion_rejected", "warning", rid=ctx.get("rid"), code=err.code, reason=err.reason, route=policy.path)
        raise
    ctx["user"], ctx["role"] = ident.sub, ident.role      # set before the role check so that a refusal is logged with who was refused
    if policy.scope not in ident.scopes or ident.role not in policy.roles:
        plog.event("policy_drift", "warning", rid=ctx.get("rid"), route=policy.path, role=ident.role, need_scope=policy.scope,
                   need_roles=sorted(policy.roles))
        raise ApiError(403, "forbidden_role", _role_sentence(policy, ident.role))
    request.state.identity = ident
    return ident
