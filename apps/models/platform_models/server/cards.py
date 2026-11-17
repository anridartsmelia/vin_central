"""The model cards and the glossary, with an ETag: /m/models, /m/models/{card_id}, /m/glossary.

The registry is demandlab.model_cards (65 cards, 61 terms, en and ka). The library already serves it at /api/models, /api/models/{card_id} and
/api/glossary, and those three routes are NOT mounted under /m/lab (one path per resource, route-policy.json not_exposed). They are served here, by
calling the library's own handler functions (the parity check compares them after the same plain_words.rewrite), and with what the contract adds:
an ETag and a 304. The one deliberate change: provider and old-app names are replaced by plain ones (plain_words.py).

    ETag        a strong validator, the first 32 hex characters of the SHA-256 of the exact body bytes
    304         when If-None-Match carries that validator (or *)
    Cache-Control: private, max-age=0, must-revalidate   (the body can change with a promotion; a browser revalidates and gets a 304)

The gateway keeps a stale-on-error copy of these three routes so the Learn pages survive a Python restart; this side only has to be cacheable.
"""
from __future__ import annotations

import hashlib

from fastapi import APIRouter, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from . import plain_words

router = APIRouter()

_CACHE_CONTROL = "private, max-age=0, must-revalidate"


def _matches(header: str | None, etag: str) -> bool:
    if not header:
        return False
    for part in header.split(","):
        part = part.strip()
        if part == "*":
            return True
        if part.startswith("W/"):
            part = part[2:]
        if part == etag:
            return True
    return False


def _with_etag(request: Request, content) -> Response:
    # the same two steps FastAPI performs for a dict return value; then the provider and old-app names are made plain (plain_words.py,
    # final polish 2026-10-21), BEFORE the ETag, so a change of words is a new validator
    resp = JSONResponse(content=plain_words.rewrite(jsonable_encoder(content)))
    etag = '"' + hashlib.sha256(resp.body).hexdigest()[:32] + '"'
    if _matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": _CACHE_CONTROL})
    resp.headers["ETag"] = etag
    resp.headers["Cache-Control"] = _CACHE_CONTROL
    return resp


@router.get("/models", include_in_schema=False)
def list_models(request: Request, cards: bool = False):
    from demandlab import api as legacy_api
    return _with_etag(request, legacy_api.models(cards))


@router.get("/models/{card_id}", include_in_schema=False)
def one_card(request: Request, card_id: str, live: bool = True):
    from demandlab import api as legacy_api
    return _with_etag(request, legacy_api.model_card(card_id, live))


@router.get("/glossary", include_in_schema=False)
def glossary(request: Request, term: str | None = None):
    from demandlab import api as legacy_api
    return _with_etag(request, legacy_api.glossary_terms(term))
