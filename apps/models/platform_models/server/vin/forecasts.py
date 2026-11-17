"""The market context of one car: how long it takes to sell, where its body type is heading, and the next four months.

The Oracle loaded its OWN copy of the demand-lab panels (`sources.py`: panel_segment, pipeline, spells, price sales, the backtest cells) and re-implemented five
forecasts on them. In the merged process the library already holds all of that in its store (the one `hotswap` follows the registry pointer with), so this module
asks the library's own plain functions on that store and nothing is loaded twice:

    duration  `demandlab.api._duration`   the hazard model's answer for the unit (the route `/m/lab/duration` is a thin wrapper of the same function), plus the
                                          gauge dial and its sentences (`demandlab.gauge`), as the Oracle served them
    outlook   `demandlab.api.forward`     the next four months for the car's body type (what `/m/lab/forward` answers for grain=segment)
    volume    the segment panel           six months against the six before (the Oracle's own small computation; the verdict's segment risk reads it)

Deleted against the Oracle: `forecast.price` (the same number as the resale champion), `forecast.pressure` (the route `/m/lab/pressure`), and
price_path.py (the library's `targets.resale.path` is served as the answer's `price_path`).

Every part fails on its own terms and says why: a car can have a duration and no outlook, and the volume trend is a property of the body type that exists even when
the specific model has too little history. Collapsing those into one "no data" is what makes a merged view useless. Results are kept per serving store generation
(a pointer flip builds a new store and starts clean).
"""
from __future__ import annotations

import threading

from .. import hotswap


def part(ok: bool, data: dict | None = None, reason: str = "") -> dict:
    return {"ok": ok, "data": data, "reason": reason}


_LOCK = threading.Lock()
_CACHE: dict[tuple, dict] = {}
_CACHE_MAX = 512


def _cached(kind: str, key: str, fn) -> dict:
    gen = hotswap.HOLDER.generation
    k = (gen, kind, key)
    with _LOCK:
        hit = _CACHE.get(k)
    if hit is not None:
        return hit
    try:
        out = fn()
    except hotswap.StoreNotReady:
        raise                      # not an answer about the car: never cached
    except Exception as e:  # noqa: BLE001 - one question failing must not take the others with it
        out = part(False, reason=_why(e))
    with _LOCK:
        if len(_CACHE) >= _CACHE_MAX:
            for old in [x for x in _CACHE if x[0] != gen] or list(_CACHE)[:64]:
                _CACHE.pop(old, None)
        _CACHE[k] = out
    return out


def _why(e: Exception) -> str:
    """A reason a person can read: the library raises HTTPException(404/400/503, text) for 'no history'; anything else says its type."""
    detail = getattr(e, "detail", None)
    return str(detail) if detail else f"{type(e).__name__}: {e}"


def clear_cache() -> None:
    with _LOCK:
        _CACHE.clear()


def _store() -> dict:
    s = hotswap.HOLDER.store
    if s is None:
        raise hotswap.StoreNotReady("the demand-lab store is not loaded yet")
    return s


def segment_of(unit: str | None) -> str | None:
    """The body type of a unit, from the sales the resale model is fitted on (the store's own copy)."""
    if not unit:
        return None
    ps = _store().get("price_sales")
    if ps is None or "segment" not in ps.columns:
        return None
    s = ps.loc[ps["unit"] == unit, "segment"].dropna()
    return str(s.iloc[0]) if len(s) else None


def sales_behind(unit: str | None) -> int:
    if not unit:
        return 0
    ps = _store().get("price_sales")
    return 0 if ps is None else int((ps["unit"] == unit).sum())


# ---------------------------------------------------------------------------------------------------------------- the three parts
def _duration(unit: str) -> dict:
    import pandas as pd
    from demandlab import api as lab
    from demandlab import gauge as gauge_mod
    s = _store()
    d = lab._duration(unit=unit, segment=None, tenure=0, asof=None)
    g = gauge_mod.compute(s["spells"], pd.Timestamp(s["manifest"]["asof"]), unit)
    return part(True, {**d, "gauge": g.to_dict(), "sentences": gauge_mod.sentences(g, unit)})


def _volume(segment: str) -> dict:
    import pandas as pd
    s = _store()
    asof = pd.Timestamp(s["manifest"]["asof"])
    p = s["panel"]["segment"].copy()
    p["month"] = pd.to_datetime(p["month"])
    p = p[(p["segment"] == segment) & (p["month"] < asof)].sort_values("month")
    if len(p) < 12:
        return part(False, reason=f"only {len(p)} months of history for {segment}")
    recent, prior = p.tail(6), p.tail(12).head(6)
    r_sold, p_sold = float(recent["sold"].sum()), float(prior["sold"].sum())
    change = (r_sold / p_sold - 1) * 100 if p_sold else 0.0
    st = (recent["sold"].sum() / max(recent["available"].sum(), 1)) * 100
    return part(True, {
        "segment": segment, "sold_last_6m": int(r_sold), "sold_prior_6m": int(p_sold), "change_pct": round(change, 1),
        "direction": "rising" if change > 5 else "falling" if change < -5 else "flat",
        "sell_through_pct": round(float(st), 1),
        "months": [str(m.date()) for m in p["month"].tail(24)], "sold": [int(v) for v in p["sold"].tail(24)]})


def _outlook(segment: str) -> dict:
    """The next four months for the body type: months that have not happened. The one number about the future, so it carries its health flags.

    It cannot know what will be listed (those cars are still at auction or on a ship), so its accuracy is the supply forecast's, which is materially worse than the
    headline one; and no backtest covers the months it spans. `health` (from the library's own route) says both.
    """
    from demandlab import api as lab
    return part(True, lab.forward(grain="segment", key=segment, approach=None, anchor=True))


def for_unit(unit: str | None, segment: str | None) -> dict:
    """{duration, outlook, volume}: each a part {ok, data, reason}. Without a unit there is nothing to say about duration; without a segment, about the rest."""
    out = {"duration": part(False, reason="this car has no unit, so there is nothing to measure a time to sell on"),
           "outlook": part(False, reason="this model has no body type recorded, and the outlook is measured per body type"),
           "volume": part(False, reason="this model has no body type recorded, and the trend is measured per body type")}
    if unit:
        out["duration"] = _cached("duration", unit, lambda: _duration(unit))
    if segment:
        out["volume"] = _cached("volume", segment, lambda: _volume(segment))
        out["outlook"] = _cached("outlook", segment, lambda: _outlook(segment))
    return out
