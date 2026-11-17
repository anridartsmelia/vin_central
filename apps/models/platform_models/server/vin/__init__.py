"""The VIN Oracle, dissolved into the merged Python app. app.py mounts `router` at /m/vin with the platform gate (identity, role, readiness, class limits).

    routes.py      the three routes (/m/vin/{vin}, /profile, /prices)
    resolver.py    the profile: one query on public.v_vehicle_profile_v1 as role vin_models, every claim per field, the trust order of public.source_trust
    bid.py         the live-bid decision (the bid's age; a bid we cannot trust is shown, never used)
    verdict.py     one verdict per answer, listing risks, codes for the client to write in the reader's language
    maxbid.py      the max-bid block: the vinprice champion's figure, the price engine's beside it, what it rests on
    validation.py  'not validated' read from the library's own backtest fields
    forecasts.py   duration, outlook and volume, from the store the process already holds
    pricing.py     the library's estimate off the request thread; the seam the compute path replaces (set_pricer)
    facts.py       meta: snapshot set, data dates, freshness
    answer.py      the answer's members, assembled
    normalize.py   make, model and odometer vocabulary (the library's modelnames underneath)
    db.py          a small pool of read-only connections
    config.py      env keys with the contract's default values

Importing this package imports no demand-lab code and opens no connection.
"""
from .routes import router

__all__ = ["router"]
