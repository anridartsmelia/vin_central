"""/m/vin: the Oracle folded into the merged Python app.

    GET /m/vin/{vin}           the one VIN answer (schemas/vin-answer.schema.json): profile, match, forecasts, price path, max bid, verdict, prices, meta.
                               Query: repair (USD), mileage_km, year (what the buyer in front of the car knows better than the feed), as_of (YYYY-MM-DD, default
                               today UTC), lang (en|ka: recorded on the verdict; the sentences stay English and carry codes).
    GET /m/vin/{vin}/profile   the resolved profile alone: no match, no forecast, no prices. What the library's resolver asks IN-PROCESS (platform_models.compat); the HTTP
                               route exists for the Car page and for tests.
    GET /m/vin/{vin}/prices    only the `prices` member, with the same overrides, meta and deal_validation.

The router is mounted by app.py at /m/vin with the platform gate (identity assertion, role and scope from the policy table, readiness, class limits). It adds nothing
to the policy: vin.answer and vin.prices are class `heavy`, vin.profile class `light`, all roles, scope vin:read.

States, in the contract's words (docs/contracts/error-and-states.md, jobs-202.md):
    404 vin_not_found            the VIN is not in vin-central (the Collect button's cue)
    422 validation_failed        the VIN is not 6 to 17 letters and digits; a query value out of range
    422 as_of_invalid / as_of_before_data (params.earliest)     the library's own rule for a date a page may price for
    202 warming                  a fit the cache does not hold is being made in the background (reason_code fits_loading); never a verdict
    202 pending (the compute path) a job exists; body carries job_id and status_url
    503 busy                     the pricing pool is full or did not finish in time; Retry-After
    503 db_unavailable           Postgres is unreachable (the app's psycopg handler); 503 models_unavailable while the store loads
    200 with verdict.call unknown   need_repair / cannot_value (a stable reason about the car) / not_a_car

The Oracle served `/api/search` (typeahead) and `/api/myauto`, `/api/price-path`, `/api/models`, `/api/glossary`: the typeahead is Nest's vehicle search now, and the
rest are deleted or served once under /m/models and /m/glossary.
"""
from __future__ import annotations

import datetime as dt
import re
from typing import Any
from urllib.parse import urlencode

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

from .. import hotswap, readiness
from .. import logging as plog
from ..identity import ApiError
from . import answer as ans
from . import bid as bidmod
from . import config, facts, forecasts, normalize, pricing, resolver
from .db import PoolBusy

router = APIRouter()

#: tests replace the clock
NOW = lambda: dt.datetime.now(dt.timezone.utc)  # noqa: E731

_EARLIEST = re.compile(r"earliest date this page prices for is (\d{4}-\d{2}-\d{2})")
_PENDING_POLL_MS = 1500          # jobs-202.md: "1500 for estimates"


# ---------------------------------------------------------------------------------------------------------------- request parsing
def clean_vin(vin: str) -> str:
    v = (vin or "").strip().upper()
    if not resolver.VIN_RE.match(v):
        raise ApiError(422, "validation_failed", "A VIN is 6 to 17 letters and digits.",
                       details=[{"field": "vin", "issue": "invalid_vin", "message": "A VIN is 6 to 17 letters and digits."}])
    return v


def check_as_of(as_of: str | None) -> str:
    """The date the answer prices for, as YYYY-MM-DD: the library's rule (a date, and not inside the data). Absent means today (UTC)."""
    try:
        return pricing.check_as_of(as_of).date().isoformat()
    except ValueError as e:
        text = str(e)
        if "is not a date" in text:
            raise ApiError(422, "as_of_invalid", "as_of must be a date, YYYY-MM-DD.", details=[{"field": "as_of", "issue": "as_of_invalid"}]) from None
        m = _EARLIEST.search(text)
        raise ApiError(422, "as_of_before_data", "as_of falls inside the data; the page prices from a later date.",
                       params={"earliest": m.group(1)} if m else None, details=[{"field": "as_of", "issue": "as_of_before_data"}]) from None


def require_ready() -> None:
    if not readiness.is_ready():
        raise ApiError(503, "models_unavailable", "The price models are not ready yet.", reason="store not loaded")


def rid_of(request: Request) -> str:
    return (request.scope.get("platform") or {}).get("rid") or plog.new_request_id()


def apply_overrides(prof: resolver.Profile, mileage_km: float | None, year: int | None) -> None:
    """What the buyer typed wins over what vin-central recorded (the auction feed's odometer is sometimes 'not actual')."""
    if year:
        prof.year = year
        # The model's name is read off its unit for that year (a 2016 'Malibu Limited' is a Gen 8 Malibu), so it is read again.
        raw = prof.fields["model"].value if "model" in prof.fields else None
        prof.model = normalize.model(raw, prof.make, year) or prof.model
    if mileage_km:
        prof.mileage_km = mileage_km


def load(vin: str) -> tuple[resolver.Profile, list[resolver.Lot]]:
    try:
        prof, lots = resolver.resolve_with_lots(vin)
    except PoolBusy:
        raise ApiError(503, "busy", "The system is busy. Try again in a moment.", retry_after_s=2, reason="database pool full") from None
    if prof is None:
        raise ApiError(404, "vin_not_found", f"{vin} is not in vin-central.", params={"vin": vin})
    return prof, lots


def result_url(request: Request, as_of: str) -> str:
    """The original request as the BROWSER made it (the gateway adds /api in front of /m), with as_of filled in."""
    q = dict(request.query_params)
    q["as_of"] = as_of
    return "/api" + request.url.path + "?" + urlencode(q)


def accepted(request: Request, priced: pricing.Priced, as_of: str) -> JSONResponse:
    """202: warming (no job) or pending (a job), per schemas/job-accepted.schema.json. Never a verdict."""
    retry = int(priced.retry_after_s or (2 if priced.status == "pending" else 3))
    h = hotswap.HOLDER.target
    pending = priced.status == "pending"
    body: dict[str, Any] = {"status": "pending" if pending else "warming", "rid": rid_of(request),
                            "poll_after_ms": _PENDING_POLL_MS if pending else min(30000, max(500, retry * 1000)), "retry_after_s": retry,
                            "result_url": result_url(request, as_of), "snapshot_set_id": int(h.set_id) if h else None}
    if not pending:
        body["reason_code"] = priced.reason_code or "fits_loading"
    if priced.job_id:
        body["job_id"] = priced.job_id
        body["status_url"] = f"/api/jobs/{priced.job_id}"
    if pending:
        body.update({"kind": priced.kind or "price.estimate", "queue": priced.queue or "estimate", "eta_s": priced.eta_s, "queue_position": priced.queue_position})
    hdr = {"Retry-After": str(retry)}
    if priced.job_id:
        hdr["Location"] = f"/api/jobs/{priced.job_id}"
    return JSONResponse(body, status_code=202, headers=hdr)


def price(prof: resolver.Profile, live: bidmod.LiveBid, repair: float | None, as_of: str, overrides: dict, request: Request) -> pricing.Priced | JSONResponse:
    """Build the car (without a bid the decision did not use) and price it; a non-answer becomes its state (202, 503, 500)."""
    import pandas as pd
    car = pricing.build_car(bidmod.strip_bid(prof.to_dict(), live), overrides)
    ident = getattr(request.state, "identity", None)
    pricing.CALLER.set((rid_of(request), getattr(ident, "email", None), result_url(request, as_of)))    # See pricing.CALLER
    priced = pricing.pricer().price(car, repair=repair, as_of=pd.Timestamp(as_of))
    if priced.status in ("ok", "refused"):
        return priced
    if priced.status in ("warming", "pending"):
        return accepted(request, priced, as_of)
    if priced.status == "busy":
        raise ApiError(503, "busy", "The system is busy. Try again in a moment.", retry_after_s=int(priced.retry_after_s or 3), reason=priced.why)
    plog.event("vin_pricing_failed", "error", rid=rid_of(request), error=(priced.why or "")[:300])
    raise ApiError(500, "internal_error", "Something went wrong on our side.", reason=priced.why)


# ---------------------------------------------------------------------------------------------------------------- the routes
@router.get("/{vin}/profile")
def vin_profile(request: Request, vin: str):
    """The resolved profile alone: no match, no forecast, no prices."""
    require_ready()
    vin = clean_vin(vin)
    prof, _ = load(vin)
    m = facts.meta(as_of=NOW().date().isoformat(), rid=rid_of(request), now=NOW().replace(microsecond=0))
    return ans.plain({"profile": prof.to_dict(), "meta": m})


@router.get("/{vin}/prices")
def vin_prices(request: Request, vin: str,
               repair: float | None = Query(None, ge=0),
               mileage_km: float | None = Query(None, gt=0),
               year: int | None = Query(None, ge=1980, le=2030),
               as_of: str | None = None):
    """Only the `prices` member of a VIN answer, with the same overrides."""
    require_ready()
    vin = clean_vin(vin)
    when = check_as_of(as_of)
    prof, lots = load(vin)
    apply_overrides(prof, mileage_km, year)
    if not prof.is_car:
        return ans.plain({"ok": False, "error": prof.not_a_car_reason, "car": None, "seconds": 0.0, "estimate": None,
                          "meta": facts.meta(as_of=when, rid=rid_of(request))})
    live = _live(prof, lots)
    priced = price(prof, live, repair, when, {"mileage_km": mileage_km, "year": year}, request)
    if isinstance(priced, JSONResponse):
        return priced
    out = ans.prices_block(priced)
    out["meta"] = facts.meta(as_of=when, rid=rid_of(request), est=priced.estimate)
    if priced.estimate and priced.estimate.get("ok"):
        from . import validation
        out["deal_validation"] = validation.derive(priced.estimate.get("targets"), validation.DEAL)
    return ans.plain(out)


@router.get("/{vin}")
def vin_answer(request: Request, vin: str,
               repair: float | None = Query(None, ge=0),
               mileage_km: float | None = Query(None, gt=0),
               year: int | None = Query(None, ge=1980, le=2030),
               as_of: str | None = None,
               lang: str = Query("en", pattern="^(en|ka)$")):
    """Everything both systems know about a VIN, and what to do about it. One verdict per answer."""
    require_ready()
    vin = clean_vin(vin)
    when = check_as_of(as_of)
    prof, lots = load(vin)
    apply_overrides(prof, mileage_km, year)
    live = _live(prof, lots)
    if not prof.is_car:
        return ans.not_a_car_answer(prof, live, facts.meta(as_of=when, rid=rid_of(request)), lang)
    priced = price(prof, live, repair, when, {"mileage_km": mileage_km, "year": year}, request)
    if isinstance(priced, JSONResponse):
        return priced
    est = priced.estimate
    unit = ((((est or {}).get("targets") or {}).get("resale") or {}).get("identity") or {}).get("unit")
    segment = forecasts.segment_of(unit)
    unit_segment = (segment, forecasts.sales_behind(unit))
    fcs = forecasts.for_unit(unit, segment)
    meta = facts.meta(as_of=when, rid=rid_of(request), est=est)
    return ans.full_answer(prof, priced, live, fcs, meta, lang, unit_segment)


def _live(prof: resolver.Profile, lots: list[resolver.Lot]) -> bidmod.LiveBid:
    s = config.get()
    return bidmod.decide(prof.fields.get("current_bid"), lots, NOW(), s.bid_max_age_h, s.bid_final_max_age_days)
