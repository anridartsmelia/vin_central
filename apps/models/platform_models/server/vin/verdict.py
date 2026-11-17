"""The layer that turns separate answers into one decision (ported from vinoracle/verdict.py; the contract is docs/contracts/answer-contract.md section 4).

Each half of the merge is already useful on its own. vin-central says this specific car is a 2015 Camry with front-end damage and a salvage title, and that the
bidding stands at $125. The demand lab says a Camry of that generation and mileage sells in Rustavi for about $6,500, takes six weeks to move, and belongs to a body
type whose volume has fallen 30% in six months. Neither half says whether to bid. That is this file.

Its numbers are the library's. The headline's max bid, resale and repair are read from the library's estimate (`from_estimate`), never formed a second time: an
earlier Oracle priced the car twice and one VIN showed two maximum bids on one page. What stays here is what no price says: damage, title, mileage, the market's
direction, the rule changes, and the state of the live bid.

Rules it keeps:

  * It never invents the missing input. Where vin-central has recorded a repair cost the library uses it and says so; where it has not, the verdict is "we need the
    repair cost" (unknown / need_repair). A bid with a guessed repair cost is the confident wrong answer that loses real money.
  * It separates "no" from "don't know". A car that cannot make money at any price is a different answer from a car we lack the data to judge.
  * A bid whose age we do not know, or that is older than N hours, or whose auction has ended, is shown and never used: the headline cannot be walk_away,
    stop_at_limit or bid_above_current and carries no headroom (verdict.schema.json enforces it). Only a `used` or `final_price` bid reaches the headline.
  * `cannot_value` is for a stable reason about the car (no unit, no sales, the library refuses it), never for load or a warm-up: those answer 202 or 503 before
    a verdict is built (jobs-202.md). `warming` is not a headline any more.

Georgian is the client's job: every sentence here is English (`text_lang: en`) and carries a code and its values.
"""
from __future__ import annotations


from . import bid as bidmod
from . import validation
from .bid import LiveBid, round_half_away
from .resolver import Profile

#: Damage categories that usually mean the car is not economically repairable for resale. Advisory only: it raises a warning, never blocks a number.
SEVERE_DAMAGE = {
    "BURN", "BURN - ENGINE", "BURN - INTERIOR", "FIRE", "FLOOD", "WATER/FLOOD",
    "ROLLOVER", "UNDERCARRIAGE", "FRAME DAMAGE", "STRIPPED", "VANDALISM",
    "MECHANICAL", "BIOHAZARD/CHEMICAL",
}
#: Title brands that restrict what a car can be sold as.
BRANDED_TITLE = ("SALVAGE", "JUNK", "DISMANTL", "CERT OF DESTRUCTION", "NON-REPAIRABLE", "PARTS ONLY", "REBUILT", "FLOOD", "LEMON")

HEADLINE_CODES = ("bid_up_to", "bid_above_current", "stop_at_limit", "walk_away", "need_repair", "no_bid", "cannot_value", "not_a_car")
REASON_CODES = ("resale", "months_to_sell", "segment_rising", "before_repair", "server")
RISK_CODES = ("damage_severe", "damage", "title_branded", "high_mileage", "segment_falling", "rule_change", "outside_coverage", "thin_whole_few", "thin_whole",
              "thin_few", "rough", "bid_stale", "bid_age_unknown", "unvalidated_target", "data_stale", "lot_past")


def risk(level: str, text: str, code: str, /, **vars) -> dict:
    """One verdict risk. The first three parameters are positional-only, so a value named `code` or `text` can travel in `vars`."""
    return {"level": level, "text": text, "code": code, "vars": vars, "text_lang": "en"}


def reason(code: str, text: str, **vars) -> dict:
    """One verdict reason: the English sentence plus the code and values behind it."""
    return {"code": code, "vars": vars, "text": text, "text_lang": "en"}


#: the library's own free-text reasons that a reader meets most, as a code (vars.why) and a plain sentence (final polish 2026-10-21). The sentences
#: are keys of the web app's Georgian dictionary where one exists (i18n/ka/car.ts), so a client without a template for the code still
#: shows Georgian through t(). Anything else stays code "server" with the library's text, the old shape.
_SERVER_REASONS: tuple[tuple[str, str, str], ...] = (
    ("No repair figure", "no_repair", "We never guess repairs: the bid comes off it dollar for dollar."),
    ("No repair estimate.", "no_repair", "We never guess repairs: the bid comes off it dollar for dollar."),
    ("The costs exceed the forecast resale price", "costs_exceed", "The costs exceed the forecast resale price. There is no bid at which this car makes money."),
    ("no resale forecast for this car", "no_resale", "The resale price could not be worked out for this car, so there is no bid."),
    ("no resale price for this car", "no_resale", "The resale price could not be worked out for this car, so there is no bid."),
    ("no approach could price this car here", "no_resale", "The resale price could not be worked out for this car, so there is no bid."),
)


def server_reason(why: str) -> dict:
    """A reason from the library's free text: a known one gets a plain sentence and vars.why (its code); the original stays in vars.server_text."""
    w = str(why or "")
    for start, code, text in _SERVER_REASONS:
        if w.startswith(start) or start in w:
            # code stays "server" (Nest's beforeRepairsVerdict drops these when repair is not known); vars.why says which one it is
            return reason("server", text, why=code, server_text=w)
    return reason("server", w)


def profile_risks(profile: Profile, volume: dict | None, engine_flags: list[str] | None) -> tuple[list[dict], list[dict]]:
    """What the car and its market say that no price does: (risks, reasons).

    `volume` is the segment's direction (forecasts.volume.data), `engine_flags` the price engine's own codes from the library's `price_engine.flags`
    (the Oracle read the same codes off its own chain run; the library runs the chain once per answer now).
    """
    out: list[dict] = []
    reasons: list[dict] = []

    dmg = (profile.damage or "").upper().strip()
    if dmg:
        name = profile.damage.title()
        if any(s in dmg for s in SEVERE_DAMAGE):
            out.append(risk("warn", f"Damage is recorded as {name}, which often makes a car uneconomic to repair for resale.", "damage_severe", damage=dmg))
        else:
            out.append(risk("note", f"Damage recorded: {name}.", "damage", damage=dmg))

    title = (profile.fields["title"].value if "title" in profile.fields else "") or ""
    if any(b in title.upper() for b in BRANDED_TITLE):
        out.append(risk("warn", f"Title is “{title}”. A branded title restricts what the car can be registered and resold as, and the resale forecast is fitted "
                                f"on ordinary market sales.", "title_branded", title=title))

    km = profile.mileage_km
    if km and km > 250_000:
        out.append(risk("warn", f"{km:,.0f} km is high — well beyond the mileage most of the sales behind this forecast were made at.", "high_mileage", km=round(km)))

    if volume:
        if volume["direction"] == "falling":
            out.append(risk("warn", f"{volume['segment']} sales are down {abs(volume['change_pct'])}% over six months. A falling segment means longer waits "
                                    f"than the time-to-sell figure suggests.", "segment_falling", segment=volume["segment"], pct=abs(volume["change_pct"])))
        elif volume["direction"] == "rising":
            reasons.append(reason("segment_rising", f"{volume['segment']} sales are up {volume['change_pct']}% over six months.",
                                  segment=volume["segment"], pct=volume["change_pct"]))

    flags = engine_flags or []
    if "external_event_open" in flags or "external_event_announced" in flags:
        out.append(risk("warn", "A registered rule change is in force for this kind of car. The range is widened; the centre is not moved, because we know "
                                "the direction and not the size.", "rule_change"))
    return out, reasons


def _min_sales() -> int:
    """The fewest recent sales the price engine prices a model from on its own."""
    try:
        from demandlab.price import MIN_SALES_BASE
        return int(MIN_SALES_BASE)
    except Exception:  # noqa: BLE001
        return 15


def thin(identity: dict | None) -> tuple[str, dict, str] | None:
    """What the card's price stands on, when that is thinner than a generation: (code, vars, English text), or None.

    The library prices a model the generation map does not have on the whole model ('RAM 1500', every year pooled), and a model with few sales partly from other
    models' sales. A bid whose basis the reader cannot see reads as measured; this says it is not.
    """
    idn = identity or {}
    unit, n = idn.get("unit"), idn.get("unit_sales")
    if not unit or n is None or int(n) == 0:
        return None
    n, low = int(n), _min_sales()
    whole = str(idn.get("generation") or "unknown").lower() in ("unknown", "nan", "none", "")
    sales = f"{n:,} company sale{'s' if n != 1 else ''}"
    vs = {"unit": unit, "n": n, "low": low}
    if whole and n < low:
        return ("thin_whole_few", vs, f"Priced on the whole model {unit}, every year pooled, from only {sales}: fewer than the {low} the price engine needs to price a "
                                      f"model on its own, and the generation map does not cover this model. Treat its prices as rough.")
    if whole:
        return ("thin_whole", vs, f"Priced on the whole model {unit} ({sales}, every year pooled): the generation map does not cover this model, so cars of other "
                                  f"generations set this price too.")
    if n < low:
        return ("thin_few", vs, f"Only {sales} of {unit}, fewer than the {low} the price engine needs to price a model on its own. Treat its prices as rough.")
    return None


def not_a_car(profile: Profile, live: LiveBid, lang: str = "en") -> dict:
    why = profile.not_a_car_reason or "not a passenger car this system prices"
    cur = live.amount_seen_usd if live.used else None        # the live bid is shown as it is; the schema wants a used bid to be a number
    return _build("unknown", "Not a car this system forecasts", "not_a_car", {}, None, cur, None, [server_reason(why)], [],
                  live, lang, resale=None, repair=(None, None), snapshot=None, source=None, validation_=validation.derive(None, validation.HEADLINE))


def _build(call, headline, code, hvars, mx, current, headroom, reasons, risks, live: LiveBid, lang, *, resale, repair, snapshot, source, validation_) -> dict:
    return {
        "call": call, "headline": headline, "headline_code": code, "headline_vars": hvars,
        "max_bid": mx, "current_bid": current, "headroom": headroom,
        "reasons": [r["text"] for r in reasons], "reason_codes": reasons,
        "risks": risks,
        "repair_used": repair[0], "repair_source": repair[1],
        "resale": resale, "source": source, "snapshot": snapshot,
        "lang": lang if lang in ("en", "ka") else "en", "text_lang": "en",
        "live_bid": live.to_dict(), "validation": validation_,
    }


def from_estimate(profile: Profile, forecasts: dict, est: dict | None, why_not: str | None, live: LiveBid, lang: str = "en") -> dict:
    """The verdict, read from the library's estimate `est` (`why_not` is the stable reason when there is none). `forecasts` is the answer's forecasts member."""
    vol = (forecasts.get("volume") or {})
    volume = vol.get("data") if vol.get("ok") else None
    flags = ((est or {}).get("price_engine") or {}).get("flags") or []
    rk, rc = profile_risks(profile, volume, flags)
    rk = list(rk) + [{**r, "text_lang": "en"} for r in bidmod.risks(live)]
    cur_i = live.amount_seen_usd if live.used else None
    lang = lang if lang in ("en", "ka") else "en"
    snap = ((est or {}).get("inputs") or {}).get("derived")
    valid = validation.derive((est or {}).get("targets"), validation.HEADLINE)

    def out(call, head, code, hvars, mx, headroom, rcs, **kw):
        return _build(call, head, code, hvars, mx, cur_i, headroom, rcs, rk, live, lang, validation_=valid, **kw)

    def unknown(head, code, why, why_code="server"):
        return out("unknown", head, code, {}, None, None, rc + [server_reason(why) if why_code == "server" else reason(why_code, why)], resale=None, repair=(None, None), snapshot=snap, source=None)

    if not est or not est.get("ok"):
        return unknown("We cannot value this car", "cannot_value", why_not or "the prices could not be worked out")
    res = (est.get("targets") or {}).get("resale") or {}
    mb = est.get("max_bid") or {}
    rep = est.get("repair") or {}
    rep_v, rep_src = rep.get("value"), rep.get("source")
    if not res.get("ok") or not res.get("champion"):
        return unknown("We cannot value this car", "cannot_value", res.get("reason") or mb.get("reason") or "no resale price for this car")

    ch = res["champion"]
    # The resale the card's max bid uses: at the expected sale date (the price engine's formula), at arrival in older answers.
    sale, arr = res.get("sale") or {}, res.get("arrival") or {}
    if ch.get("at_sale"):
        at, basis, day = ch["at_sale"], "sale", sale.get("date")
        when = f" when it is expected to sell ({day})" if day else ""
    else:
        at, basis, day = ch.get("at_arrival") or {"median": ch.get("median")}, "arrival", arr.get("date")
        when = f" when it arrives ({day})" if day else ""
    resale = round_half_away(float(at["median"])) if at.get("median") is not None else None
    if resale is not None:
        rc.insert(0, reason("resale", f"A car like this resells for about ${resale:,} in Rustavi{when}.", v=resale, date=day, basis=basis))
    cov = est.get("price_engine_coverage") or {}
    if cov.get("covered") is False:
        rk.append(risk("warn", f"Outside the price engine's coverage ({cov.get('code')}): {cov.get('reason')} The prices come from our backup price models, "
                               f"which price it anyway.", "outside_coverage", code=cov.get("code"), reason=cov.get("reason")))
    months = mb.get("months_to_sell")
    if months:
        rc.insert(1, reason("months_to_sell", f"Expect about {months:.1f} months to sell it once it is listed.", m=round(float(months), 1)))
    t = thin(res.get("identity"))
    if t:
        rk.insert(0, risk("warn", t[2], t[0], **t[1]))
    for r in ((est.get("deal") or {}).get("rough") or []):
        rk.append(risk("warn", f"Treat the numbers as rough: {r.get('text')}.", "rough", rough=r.get("code"), text=r.get("text")))

    base = dict(resale=resale, repair=(rep_v, rep_src), snapshot=snap, source="prices")

    if not mb.get("usable") or mb.get("max_bid") is None:
        blocking = mb.get("blocking") or []
        why = blocking[0] if blocking else (mb.get("reason") or "the bid could not be formed")
        whys = [server_reason(why)]
        if rep_v is None:
            # A missing input, not a rejection of the car.
            before = mb.get("before_repair")
            if before and before > 0:
                whys.append(reason("before_repair", f"Before repairs, the most to pay is ${before:,}; every dollar of repair comes off that.", v=before))
            return out("unknown", "We need the repair cost before we can bid", "need_repair", {}, None, None, rc + whys, **base)
        return out("no-bid", "Not worth bidding on", "no_bid", {}, None, None, rc + whys, **base)

    mx = round_half_away(float(mb["max_bid"]))
    headroom = (mx - cur_i) if cur_i is not None else None
    if cur_i is None:
        head, call, code = f"Bid up to ${mx:,}", "bid", "bid_up_to"
    elif headroom > 0:
        head, call, code = f"Bid up to ${mx:,} — ${headroom:,} above the current bid", "bid", "bid_above_current"
    elif headroom == 0:
        head, call, code = f"Stop here — bidding has reached our ${mx:,} limit", "no-bid", "stop_at_limit"
    else:
        head = f"Walk away — bidding is already at ${cur_i:,}, above our ${mx:,} limit"
        call, code = "no-bid", "walk_away"
    return out(call, head, code, {"max": mx, "current": cur_i, "room": headroom}, mx, headroom, rc, **base)
