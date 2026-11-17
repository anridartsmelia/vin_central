"""The demand-lab routes, mounted UNCHANGED under /m/lab.

The library (`demandlab.api`) is a FastAPI app with 31 routes at /api/<x>. This module takes its APIRoute objects, leaves every handler
untouched (same function objects, same signatures, same bodies, so no fit is re-keyed and the baseline parity holds), and includes them
into the platform app with prefix /m/lab and the identity dependency:

    library route        mounted at          published as (the alias table)    gateway id
    /api/meta            /m/lab/api/meta     /m/lab/meta                       lab.meta
    /api/vinprice/meta   /m/lab/api/...      /m/lab/vinprice/meta              lab.vinprice_meta

Plan section 9 writes `app.include_router(demandlab.api.app.router, prefix='/m/lab')`. That is done here with two differences, both on
purpose and both visible in `skipped`:

  1. Only APIRoute objects are included. The library app's router also holds FastAPI's own docs routes (/openapi.json, /docs, /redoc), which are
     plain Route objects: include_router copies them WITHOUT dependencies, so they would answer without an assertion.
  2. Five routes are not mounted (docs/contracts/route-policy.json, not_exposed): analyst/break and narrate are language-model routes (plan rule 15:
     no paid-API path on this platform), and models, models/{card_id} and glossary are served by cards.py with an ETag, one path per resource.
     That leaves the 26 routes the contract lists as lab.*.

The library's CORS middleware belongs to ITS app object, not to its router, so it is not carried over: this API has no CORS (the browser only talks to Nest).

The alias table is a pure ASGI middleware that rewrites /m/lab/<x> to /m/lab/api/<x> before routing. A request for the mounted form /m/lab/api/<x>
directly is answered 404 (one published path per route). The table is built from the mounted routes, so it cannot disagree with them.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from fastapi import APIRouter
from fastapi.routing import APIRoute

from . import identity
from . import logging as plog

PREFIX = "/m/lab"
MOUNT_INFIX = "/api"

#: library path -> why it is not mounted
DENY: dict[str, str] = {
    "/api/analyst/break": "language-model route; no paid-API path on this platform (plan rule 15)",
    "/api/narrate": "language-model route; no paid-API path on this platform (plan rule 15)",
    "/api/models": "served by /m/models (cards.py) with an ETag; one path per resource",
    "/api/models/{card_id}": "served by /m/models/{card_id} (cards.py)",
    "/api/glossary": "served by /m/glossary (cards.py)",
}


@dataclass
class Mount:
    router: APIRouter
    mounted: list[str] = field(default_factory=list)          # library paths that are mounted
    skipped: list[tuple[str, str]] = field(default_factory=list)
    alias: dict[str, str] = field(default_factory=dict)       # published path -> mounted path


def build() -> Mount:
    """Collect the library's routes (imports demandlab.api: the startup assert and VINPRICE_WARM=0 must already be in place)."""
    from demandlab import api as legacy_api
    r = APIRouter()
    m = Mount(router=r)
    for route in legacy_api.app.router.routes:
        path = getattr(route, "path", "?")
        if not isinstance(route, APIRoute):
            m.skipped.append((path, "not an API route (the library app's own docs and openapi routes)"))
            continue
        if path in DENY:
            m.skipped.append((path, DENY[path]))
            continue
        if not path.startswith(MOUNT_INFIX + "/"):
            raise identity.ConfigError(f"the library route {path} is not under {MOUNT_INFIX}/; the alias table does not know it")
        r.routes.append(route)
        m.mounted.append(path)
        m.alias[PREFIX + path[len(MOUNT_INFIX):]] = PREFIX + path
    return m


def check_against_policy(m: Mount) -> None:
    """The published paths must equal the lab.* entries of the policy table (route-policy.json): a library that grew or lost a route fails loudly."""
    want = {p.path for p in identity.POLICY if p.id.startswith("lab.")}
    got = set(m.alias)
    if want != got:
        raise identity.ConfigError(
            "the mounted library routes differ from the policy table: only in the library: "
            f"{sorted(got - want)}; only in the policy: {sorted(want - got)}")


def mount(app: Any, dependencies: list) -> Mount:
    m = build()
    check_against_policy(m)
    app.include_router(m.router, prefix=PREFIX, dependencies=dependencies)
    plog.event("legacy_mounted", routes=len(m.mounted), skipped=[p for p, _ in m.skipped])
    return m


class AliasMiddleware:
    """/m/lab/<x> -> /m/lab/api/<x> (published to mounted); the mounted form is not published."""

    def __init__(self, app, table: dict[str, str]):
        self.app = app
        self.table = table

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            path = scope["path"]
            target = self.table.get(path)
            if target is not None:
                scope = dict(scope)
                scope["path"] = target
                scope["raw_path"] = target.encode()
            elif path.startswith(PREFIX + MOUNT_INFIX + "/"):
                # the mounted form is an implementation detail: not published, so not served
                scope = dict(scope)
                scope["path"] = "/m/lab/api/__not_published__"
                scope["raw_path"] = scope["path"].encode()
        await self.app(scope, receive, send)
