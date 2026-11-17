"""One VIN in, one decision out: the answer's members, stage by stage, each separately visible (ported from vinoracle/api.py; shape: schemas/vin-answer.schema.json).

The order is the pipeline, and each stage is separately visible in the response on purpose. A merged answer that only shows its conclusion is impossible to argue
with: when the number looks wrong the reader needs to see whether the car was identified wrongly, matched to the wrong model, or priced oddly.

    profile      who the car is, field by field, with every claim and when it was observed
    match        which generation unit the card priced it as, and how many company sales stand behind that (read from the LIBRARY's own identity: the Oracle's separate
                 matcher and `_card_basis` are gone, so the headline can no longer say "no history for this model" above a price that has one)
    forecasts    duration (time to sell), outlook (the body type's next four months), volume (six months against the six before)
    price_path   the library's own month-by-month curve (`targets.resale.path`), not a second one computed here
    max_bid      {ok, data, reason}: ONE function's number, the engine's figure beside it, and what it rests on (maxbid.py)
    verdict      the decision, with the live bid's state and what the headline rests on (verdict.py)
    prices       the library's estimate with the car that was sent, so a price that looks wrong can be traced to its input
    deal_validation   whether the deal block inside `prices` (it rests on the auction target too) has a valid test
    meta         the snapshot set, the dates, the freshness (facts.py)

Legacy fields kept for one release so the port is mechanical: `asof` equals meta.data_as_of and `snapshot` equals meta.snapshot.
"""
from __future__ import annotations

import datetime as dt
import math
from typing import Any

from . import forecasts as fc
from . import maxbid, validation
from . import verdict as verdictmod
from .bid import LiveBid
from .pricing import Priced
from .resolver import Profile


def plain(o: Any) -> Any:
    """JSON-safe copy: numpy and pandas scalars become Python numbers, NaN and infinity become null, timestamps become ISO text, sets become sorted lists."""
    if o is None or isinstance(o, (bool, str)):
        return o
    if isinstance(o, int) and not hasattr(o, "dtype"):
        return o
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {str(k): plain(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [plain(v) for v in o]
    if isinstance(o, (set, frozenset)):
        return sorted(plain(v) for v in o)
    if hasattr(o, "tolist"):                                # numpy scalar (-> Python scalar), numpy array, pandas Series/Index (-> list)
        return plain(o.tolist())
    if isinstance(o, (dt.datetime, dt.date)) or hasattr(o, "isoformat"):
        return o.isoformat()
    return str(o)


def match_block(profile: Profile, est: dict | None, unit_segment: tuple[str | None, int]) -> dict:
    """Which unit the library priced the car as and what stands behind it. `unit_segment` is (segment, company sales of the unit) from the store."""
    if not profile.is_car:
        return {"ok": False, "unit": None, "model_key": None, "generation": None, "reason": profile.not_a_car_reason, "sales_behind": 0, "segment": None}
    res = ((est or {}).get("targets") or {}).get("resale") or {}
    idn = (res.get("identity") or {}) if res.get("ok") else {}
    unit, n = idn.get("unit"), idn.get("unit_sales")
    seg, store_n = unit_segment
    gen = None if str(idn.get("generation")) in ("unknown", "None", "nan", "") else idn.get("generation")
    n = int(n if n is not None else store_n or 0)
    make_model = " ".join(x for x in (profile.make, profile.model) if x) or None
    if not unit:
        why = ("no price could be made for this car" if not est or not est.get("ok") else
               res.get("reason") or "the library found no unit for this car")
        return {"ok": False, "unit": None, "model_key": make_model, "generation": None, "reason": why, "sales_behind": 0, "segment": None}
    if gen and n > 0:
        return {"ok": True, "unit": unit, "model_key": make_model, "generation": gen, "reason": "", "sales_behind": n, "segment": seg}
    if gen is None:
        how = (f"the generation map does not cover this model, so it is priced on the whole model {unit} "
               f"({n:,} company sale{'s' if n != 1 else ''}, every year pooled)")
    else:
        how = f"no {unit} has ever sold in this market's data, so its resale is borrowed from other models"
    return {"ok": False, "unit": unit, "model_key": make_model, "generation": gen, "reason": how, "sales_behind": n, "segment": seg}


def price_path_block(est: dict | None) -> dict:
    res = ((est or {}).get("targets") or {}).get("resale") or {}
    path = res.get("path") if res.get("ok") else None
    if path:
        return {"ok": True, "data": path, "reason": ""}
    why = ("no price could be made for this car" if not est or not est.get("ok") else res.get("reason") or "the library returned no price path for this car")
    return {"ok": False, "data": None, "reason": why}


def prices_block(priced: Priced) -> dict:
    """The `prices` member: the library's estimate untouched, with the car that was sent and how long it took (the Oracle's `prices.section` shape)."""
    if priced.status == "ok":
        return {"ok": True, "error": None, "car": priced.car, "seconds": priced.seconds, "estimate": priced.estimate}
    return {"ok": False, "error": priced.why, "car": priced.car, "seconds": priced.seconds, "estimate": None}


def not_a_car_answer(profile: Profile, live: LiveBid, meta: dict, lang: str) -> dict:
    why = profile.not_a_car_reason
    return plain({
        "profile": profile.to_dict(), "asof": meta["data_as_of"], "snapshot": meta["snapshot"],
        "match": match_block(profile, None, (None, 0)),
        "forecasts": {k: fc.part(False, reason=why) for k in ("duration", "outlook", "volume")},
        "price_path": {"ok": False, "data": None, "reason": why},
        "max_bid": {"ok": False, "reason": why},
        "verdict": verdictmod.not_a_car(profile, live, lang),
        "prices": {"ok": False, "error": why, "car": None, "seconds": 0.0, "estimate": None},
        "meta": meta,
    })


def full_answer(profile: Profile, priced: Priced, live: LiveBid, forecasts: dict, meta: dict, lang: str, unit_segment: tuple[str | None, int]) -> dict:
    est = priced.estimate
    why = priced.why
    mb = maxbid.part(est, why or "")
    v = verdictmod.from_estimate(profile, forecasts, est, why, live, lang)
    out = {
        "profile": profile.to_dict(), "asof": meta["data_as_of"], "snapshot": meta["snapshot"],
        "match": match_block(profile, est, unit_segment),
        "forecasts": forecasts,
        "price_path": price_path_block(est),
        "max_bid": mb,
        "verdict": v,
        "prices": prices_block(priced),
        "meta": meta,
    }
    if est and est.get("ok"):
        out["deal_validation"] = validation.derive(est.get("targets"), validation.DEAL)
        derived = (est.get("inputs") or {}).get("derived")
        if derived and derived != meta["snapshot"]:
            out["snapshot_note"] = (f"The prices come from price-engine snapshot {derived}; the serving set is {meta['snapshot']}. "
                                    f"They differ until the library follows the registry pointer natively.")
    return plain(out)
