"""The max-bid block of a VIN answer: ONE function's number, the engine's figure beside it, and what it rests on (D4; answer-contract.md section 7).

    headline   the vinprice champion basis: the library's own `estimate.max_bid` (resale at the expected sale date, landed cost, repair plus the $500
               contingency, margin, the whole risk buffer). This is what both live Car pages show today, so the demo's numbers do not move.
    reference  the price engine's own figure beside it, labelled (`price_engine_reference`): the SAME formula (`demandlab.maxbid.compute`, same policy, same landed
               cost, same months) applied to the engine's resale central and low. The screen never ranks the two.
    validation what the headline rests on: the resale champion only (validation.HEADLINE). The auction flag belongs on the deal, not here.

Nothing here prices a car: it reads the library's answer (`est`) and applies the library's max-bid function once more to the engine's resale.
"""
from __future__ import annotations

from typing import Any

from . import validation
from .bid import round_half_away


def _int(x: Any) -> int | None:
    return None if x is None else round_half_away(float(x))


def engine_max_bid(est: dict, repair: float | None) -> int | None:
    """The max bid the engine's resale would give under the same policy; None when the engine issued no figure, or the bid is not usable (no repair)."""
    pe = est.get("price_engine") or {}
    if not pe.get("issued") or pe.get("central") is None or pe.get("low") is None:
        return None
    from demandlab import maxbid as M
    from demandlab.vinprice import estimate as E
    mb = est.get("max_bid") or {}
    pol = mb.get("policy") or {}
    kw = {k: pol[k] for k in ("capital_rate", "margin_pct", "risk_factor", "repair_contingency", "carry_in_bid", "destination") if k in pol}
    b = M.compute(resale_central=float(pe["central"]), resale_low=float(pe["low"]), unit=mb.get("landed_unit") or "",
                  months_to_sell=mb.get("months_to_sell"), costs=E.landed_costs(), repair=repair, policy=M.BidPolicy(**kw), lang="en",
                  holding_months=(mb.get("holding") or {}).get("months"))
    return _int(b.max_bid) if b.usable else None


def reference(est: dict, headline: int | None, repair: float | None) -> dict:
    pe = est.get("price_engine") or {}
    cov = est.get("price_engine_coverage") or {}
    issued = bool(pe.get("issued"))
    ref_bid = None
    try:
        ref_bid = engine_max_bid(est, repair)
    except Exception:  # noqa: BLE001 - the reference is context; a failure in it must not take the answer down
        ref_bid = None
    delta = None
    if headline is not None and ref_bid:
        delta = round((headline - ref_bid) / ref_bid * 100.0, 1)
    return {"source": "price_engine", "label_code": "price_engine_reference", "issued": issued, "max_bid": ref_bid,
            "resale_central": pe.get("central") if issued else None, "resale_low": pe.get("low") if issued else None, "delta_pct": delta,
            "coverage": {"covered": cov.get("covered"), "code": cov.get("code")}}


def part(est: dict | None, why: str = "") -> dict:
    """{ok, data, reason}: the answer's `max_bid` member. Not ok only when there is no resale champion to price from (the reason says why).

    When it is not ok there is no `data` key at all (vin-answer.schema.json: `data`, if present, is a max-bid block; null is not one)."""
    if not est or not est.get("ok"):
        return {"ok": False, "reason": why or "the prices could not be worked out"}
    res = (est.get("targets") or {}).get("resale") or {}
    if not res.get("ok") or not res.get("champion"):
        return {"ok": False, "reason": res.get("reason") or (est.get("max_bid") or {}).get("reason") or "no resale price for this car"}
    mb = dict(est.get("max_bid") or {})
    headline = _int(mb.get("max_bid")) if mb.get("usable") else None
    repair = (est.get("repair") or {}).get("value")
    data = {**mb, "max_bid": headline, "usable": bool(mb.get("usable")) and headline is not None, "basis": "vinprice_champion",
            "reference": reference(est, headline, repair),
            "validation": validation.derive(est.get("targets"), validation.HEADLINE),
            "source": "prices", "snapshot": (est.get("inputs") or {}).get("derived")}
    return {"ok": True, "data": data, "reason": ""}
