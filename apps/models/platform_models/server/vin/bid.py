"""The live-bid decision: when did we see this bid, and may a verdict stand on it? (docs/contracts/answer-contract.md section 8)

The Oracle printed `current_bid` with no age. A bid read days ago could make the page say "Walk away" about a lot that is now cheap. Here the decision carries when
OUR system saw the bid, and a bid it cannot trust is shown but not used.

    inputs   the bid field of the profile (value text, the source that won, the picked claim's `observed_at`), the VIN's lots (auction time, import time),
             the clock `now`, and N (`BID_MAX_AGE_HOURS`, proposed 6, the economics owner's number; echoed in every answer as `max_age_h`)
    output   a LiveBid with the nine fields of verdict.live_bid plus `amount_seen_usd` (always the amount the source recorded)

The decision table (rows are checked top to bottom, the first that fits wins):

    no bid value recorded                                                 none      / none            current_bid null
    a bid exists, no usable `observed_at`                                 unknown   / ignored_unknown_age
    the auction is past and the bid was first seen on a LATER UTC day     stale     / ignored_stale   kind final: the SOLD price, shown as such (risk lot_past), never used (D13)
    the auction is past otherwise (seen on the day, or before it)         stale     / ignored_stale   the auction has ended; the bid may be mid-sale
    the auction day has begun and the bid was seen before that day        stale     / ignored_stale
    the bid is older than N hours                                         stale     / ignored_stale
    otherwise                                                             fresh     / used

`observed_at` is the picked claim's `observed_at` from public.v_vehicle_profile_v1: the time the attribute row last CHANGED (TypeORM UpdateDateColumn), which can
only make a bid look older than it is, never newer. It is NOT the time the auction house posted the bid. Only when the claim has no time at all does the newest
import of a lot of the same source stand in (the lot row's `imported_at`, the time the row was first created: also a lower bound).

"The auction day has begun" is a UTC calendar day compared with the UTC day of the lot's auction time; a lot whose auction text the view cannot parse has
auction_state `unknown`, and then only the age rule applies. A lot whose auction is past is never `fresh`.

An ignored bid is also removed from the profile that is handed to the pricing library (`strip_bid`), so it cannot floor the auction draws of the deal
(docs/contracts/jobs-202.md section 3): the library's `car_from_profile` reads the Copart claim of `current_bid`, so the whole field is dropped.
"""
from __future__ import annotations

import datetime as dt
import math
import re
from dataclasses import dataclass
from typing import Any

from .resolver import Field, Lot, iso_z

SOURCES = ("copart", "iaai", "apiauctions", "autohelperbot")
USED = ("used", "final_price")


def round_half_away(x: float) -> int:
    """Whole dollars, halves away from zero (the contract's rounding; Python's round() rounds halves to even)."""
    return int(math.floor(x + 0.5)) if x >= 0 else -int(math.floor(-x + 0.5))


def money(text: Any) -> float | None:
    """A dollar amount out of a feed's text ('$1,200', '1,200 USD'), or None when it is not a positive number."""
    if text is None:
        return None
    digits = re.sub(r"[^\d.]", "", str(text))
    try:
        v = float(digits)
    except ValueError:
        return None
    return v if v > 0 else None


@dataclass(frozen=True)
class LiveBid:
    present: bool
    kind: str                         # live | final | unknown | none
    amount_seen_usd: int | None
    source: str | None
    observed_at: str | None           # UTC ISO 'Z'
    age_s: int | None
    age_state: str                    # fresh | stale | unknown | closed | none
    max_age_h: float
    auction_at: str | None            # YYYY-MM-DD (UTC day)
    auction_state: str                # upcoming | today | past | unknown
    decision_use: str                 # used | ignored_stale | ignored_unknown_age | final_price | none

    @property
    def used(self) -> bool:
        return self.decision_use in USED

    def to_dict(self) -> dict:
        return {"present": self.present, "kind": self.kind, "amount_seen_usd": self.amount_seen_usd, "source": self.source,
                "observed_at": self.observed_at, "age_s": self.age_s, "age_state": self.age_state,
                "max_age_h": int(self.max_age_h) if float(self.max_age_h).is_integer() else self.max_age_h,
                "auction_at": self.auction_at, "auction_state": self.auction_state, "decision_use": self.decision_use}


def pick_lot(lots: list[Lot], source: str | None) -> Lot | None:
    """The lot whose auction the bid belongs to: the newest import of the bid's own source with a known auction time, else the newest with one."""
    known = [l for l in lots if l.auction_at is not None]
    for l in sorted(known, key=lambda l: l.imported_at or dt.datetime.min.replace(tzinfo=dt.timezone.utc), reverse=True):
        if source and l.source == source:
            return l
    return max(known, key=lambda l: l.imported_at or dt.datetime.min.replace(tzinfo=dt.timezone.utc)) if known else None


def _day(d: dt.datetime) -> dt.date:
    return d.astimezone(dt.timezone.utc).date()


def auction_state(auction_at: dt.datetime | None, now: dt.datetime) -> str:
    if auction_at is None:
        return "unknown"
    if auction_at <= now:
        return "past"
    return "today" if _day(auction_at) == _day(now) else "upcoming"


#: How many days after the auction day a final price is still USED as the bid. A sale from months ago ("the lot sold for $1,100 on 20 July") is history,
#: not a bid to compare a limit with: the page would say "Bidding is already at $1,100, above this limit" about a lot nobody can bid on. Beyond this many days the amount is
#: still shown (kind final, amount_seen_usd, the lot_past risk) but not used, like any stale bid. Config: BID_FINAL_MAX_AGE_DAYS (server/vin/config.py).
FINAL_MAX_AGE_DAYS = 7


def decide(bid_field: Field | None, lots: list[Lot], now: dt.datetime, max_age_h: float, final_max_age_days: float = FINAL_MAX_AGE_DAYS) -> LiveBid:
    """The decision table above. `now` is timezone-aware UTC."""
    amount = money(bid_field.value) if bid_field is not None else None
    if bid_field is None or amount is None:
        return LiveBid(False, "none", None, None, None, None, "none", max_age_h, None, "unknown", "none")
    seen = round_half_away(amount)
    source = bid_field.source if bid_field.source in SOURCES else None
    claim = bid_field.picked_claim()
    observed = None
    if claim is not None and claim.observed_at:
        observed = dt.datetime.fromisoformat(claim.observed_at.replace("Z", "+00:00"))
    lot = pick_lot(lots, source)
    if observed is None and source:
        stamps = [l.imported_at for l in lots if l.source == source and l.imported_at is not None]
        observed = max(stamps) if stamps else None
    a_at = lot.auction_at if lot is not None else None
    a_state = auction_state(a_at, now)
    a_day = _day(a_at).isoformat() if a_at is not None else None
    age_s = None if observed is None else max(0, int((now - observed).total_seconds()))
    obs_s = iso_z(observed)

    def out(kind, age_state, use):
        return LiveBid(True, kind, seen, source, obs_s, age_s, age_state, max_age_h, a_day, a_state, use)

    if observed is None:
        return out("unknown", "unknown", "ignored_unknown_age")
    if a_state == "past":
        if _day(observed) > _day(a_at):
            # D13: the price the lot closed at is a SOLD price. It is shown as such (kind final, amount_seen_usd, the lot_past risk
            # says "final price") and NEVER used: nobody can bid on a finished auction, so it must not drive "Walk away" / "Bidding is already above".
            # (final_max_age_days is kept in the signature for callers; it no longer turns a final price into a used bid.)
            return out("final", "stale", "ignored_stale")
        return out("live", "stale", "ignored_stale")
    live_kind = "live" if a_state in ("upcoming", "today") else "unknown"
    if a_at is not None and _day(now) >= _day(a_at) and _day(observed) < _day(a_at):
        return out(live_kind, "stale", "ignored_stale")          # the auction day has begun and this bid is from before it
    if age_s > max_age_h * 3600:
        return out(live_kind, "stale", "ignored_stale")
    return out(live_kind, "fresh", "used")


def strip_bid(profile_dict: dict, live: LiveBid) -> dict:
    """The profile as handed to the pricing library: without `current_bid` whenever the decision does not use the bid."""
    if live.used or "current_bid" not in (profile_dict.get("fields") or {}):
        return profile_dict
    fields = {k: v for k, v in profile_dict["fields"].items() if k != "current_bid"}
    return {**profile_dict, "fields": fields}


def age_words(age_s: int | None) -> str:
    if age_s is None:
        return "an unknown time"
    if age_s < 3600:
        m = max(1, age_s // 60)
        return f"{m} minute{'s' if m != 1 else ''}"
    if age_s < 48 * 3600:
        h = age_s // 3600
        return f"{h} hour{'s' if h != 1 else ''}"
    d = age_s // 86400
    return f"{d} day{'s' if d != 1 else ''}"


def risks(live: LiveBid) -> list[dict]:
    """The risks the bid decision adds to a verdict: [{level, code, vars, text}], in the verdict's own shape (verdict.Risk.to_dict adds text_lang)."""
    out: list[dict] = []
    amt = live.amount_seen_usd
    n = int(live.max_age_h) if float(live.max_age_h).is_integer() else live.max_age_h
    if live.decision_use == "ignored_stale" and live.kind == "final":
        pass                                   # a sold price is not a stale bid: the lot_past risk below names it as the final price
    elif live.decision_use == "ignored_stale":
        old = live.age_s is not None and live.age_s > live.max_age_h * 3600
        if live.auction_state == "past":
            tail = " and the auction has ended"
        elif not old:
            tail = " and was seen before the auction day began"
        else:
            tail = ""
        out.append({"level": "warn", "code": "bid_stale", "vars": {"amount": amt, "age_s": live.age_s, "max_age_h": n},
                    "text": f"The last bid we saw, ${amt:,}, is {age_words(live.age_s)} old{tail}, so it is not used. Check the live bid before you bid."})
    elif live.decision_use == "ignored_unknown_age":
        out.append({"level": "warn", "code": "bid_age_unknown", "vars": {"amount": amt},
                    "text": f"A bid of ${amt:,} is recorded for this car, but we do not know when it was seen, so it is not used. Check the live bid before you bid."})
    if live.auction_state == "past":
        shown = (f"${amt:,} is the price it sold at (final price), not a live bid" if live.kind == "final" and amt is not None
                 else "any bid shown is not the live one")
        out.append({"level": "warn", "code": "lot_past", "vars": {"auction_at": live.auction_at},
                    "text": f"The auction for this lot was on {live.auction_at} and has ended; {shown}. Do not plan a bid on this lot."})
    return out
