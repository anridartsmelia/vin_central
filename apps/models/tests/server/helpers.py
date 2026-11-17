"""Shared helpers tests. RUN ON THE GPU HOST ONLY (venv ~/platform/venv-models; PYTHONPATH = the release's apps/models and the staged lab).

    make_keypair()                 an EC P-256 key pair and the PYTHON_TRUSTED_KEYS entry for it
    claims(...) / sign(...)        an assertion exactly as docs/contracts/identity-assertion.md describes it, with overrides for the negative tests
    toy_app()                      the real middleware stack, error handlers, guard and class limits around routes that exist in the policy table
    validate(schema, body)         JSON Schema (draft 2020-12) validation against docs/contracts/schemas, when the contracts are in the release
"""
from __future__ import annotations

import base64
import json
import time
import uuid
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends, FastAPI, Request   # module level: FastAPI resolves the string annotations of route functions from here

REPO = Path(__file__).resolve().parents[4]
SCHEMAS = REPO / "docs" / "contracts" / "schemas"


def make_keypair(kid: str = "vin-nest-202610"):
    priv = ec.generate_private_key(ec.SECP256R1())
    spki = priv.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    return priv, f"{kid}:{base64.b64encode(spki).decode()}"


def trusted(*entries: str) -> str:
    return ",".join(entries)


def new_rid() -> str:
    return str(uuid.uuid4())


def claims(rid: str | None = None, *, role: str = "admin", now: float | None = None, kid: str = "vin-nest-202610", **over) -> dict:
    from platform_models.server import identity
    now = int(time.time() if now is None else now)
    known = role if isinstance(role, str) and role in identity.ROLE_SCOPES else "expert"      # an invalid role keeps a plausible scope list
    c = {"iss": "vin-nest", "aud": "vin-models", "sub": "7", "email": "someone@example.test", "role": role,
         "scopes": sorted(identity.ROLE_SCOPES[known]), "rid": rid or new_rid(), "iat": now, "exp": now + 60, "kid": kid}
    c.update(over)
    for k in [k for k, v in c.items() if v is ...]:     # `...` removes a claim
        del c[k]
    return c


def sign(priv, c: dict, *, kid: str = "vin-nest-202610", headers: dict | None = None, alg: str = "ES256") -> str:
    h = {"kid": kid}
    h.update(headers or {})
    return jwt.encode(c, priv, algorithm=alg, headers=h)


def b64u(obj) -> str:
    raw = obj if isinstance(obj, bytes) else json.dumps(obj, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def forged(header: dict, c: dict, signature: bytes = b"x" * 64) -> str:
    """A token whose header and claims are whatever the test says and whose signature cannot verify."""
    return f"{b64u(header)}.{b64u(c)}.{b64u(signature)}"


# ------------------------------------------------------------------------------------------------------------------------ schemas
_VALIDATORS: dict = {}


def validator(schema_file: str):
    if schema_file in _VALIDATORS:
        return _VALIDATORS[schema_file]
    if not SCHEMAS.exists():
        return None
    import jsonschema
    from referencing import Registry, Resource
    resources = []
    for f in SCHEMAS.glob("*.schema.json"):
        doc = json.loads(f.read_text())
        resources.append((doc["$id"], Resource.from_contents(doc)))
    reg = Registry().with_resources(resources)
    schema = json.loads((SCHEMAS / schema_file).read_text())
    v = jsonschema.Draft202012Validator(schema, registry=reg)
    _VALIDATORS[schema_file] = v
    return v


def validate(schema_file: str, body) -> list[str]:
    """Error messages of `body` against a contract schema ([] = valid; None if the contracts are not in this release)."""
    v = validator(schema_file)
    if v is None:
        return []
    return [f"{'/'.join(map(str, e.path))}: {e.message}" for e in v.iter_errors(body)]


# ------------------------------------------------------------------------------------------------------------------------ toy app
def toy_app(extra_routes=None, *, limiter=None):
    """FastAPI app = the production middleware, error handlers and gate, routes that exist in identity.POLICY, trivial handlers."""
    from platform_models.server import app as appmod
    from platform_models.server import identity, limits
    from platform_models.server import logging as plog

    if limiter is not None:
        limits.LIMITER = limiter
    a = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    appmod._install_error_handlers(a)
    r = APIRouter(dependencies=[Depends(appmod.platform_gate)])

    @r.get("/m/ops/monitor")
    async def monitor(request: Request):
        return {"ok": True, "cookie": request.headers.get("cookie"), "authorization": request.headers.get("authorization"),
                "service_token": request.headers.get("x-service-token"), "user": request.state.identity.sub, "role": request.state.identity.role}

    @r.post("/m/ops/promote")
    async def promote():
        return {"ok": True}

    @r.get("/m/glossary")
    async def glossary():
        return {"ok": True}

    @r.get("/m/lab/api/meta")          # the mounted form of lab.meta: needs the store
    async def lab_meta():
        return {"ok": True}

    @r.get("/m/ops/runs")
    async def runs():
        import asyncio
        await asyncio.sleep(0.4)
        return {"ok": True}

    @r.get("/m/unknown")               # NOT in the policy table: the guard must fail closed
    async def unknown():
        return {"ok": True}

    @r.post("/m/ops/jobs")
    async def jobs(request: Request):
        body = await request.body()
        return {"n": len(body)}

    for fn in (extra_routes or []):
        fn(r)
    a.include_router(r)
    a.add_middleware(identity.StripCredentialsMiddleware)
    a.add_middleware(appmod.BodyLimitMiddleware)
    a.add_middleware(plog.RequestContextMiddleware)
    return a
