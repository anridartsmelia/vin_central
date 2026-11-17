"""The live-bid decision (docs/contracts/answer-contract.md section 8). A bid whose age we do not know, or that is too old, or whose auction is over, is never used."""
from __future__ import annotations

import datetime as dt
import random
import unittest

from platform_models.server.vin import bid, resolver
from . import helpers as h

NOW = h.ts(2026, 10, 20, 12, 0)
N = 6.0


def field(value="$1,900", source="copart", observed="2026-10-20T11:00:00Z"):
    return resolver.Field("current_bid", value, source, [resolver.Claim(source, value, observed)])


def lot(source="copart", auction=None, imported=None):
    return resolver.Lot(source, imported, auction)


def decide(f, lots=(), now=NOW, n=N):
    return bid.decide(f, list(lots), now, n)


class TableTests(unittest.TestCase):
    def check_schema(self, live):
        self.assertEqual(h.validate_ref("verdict.schema.json", "#/$defs/liveBid", live.to_dict()), [], live.to_dict())

    def test_no_bid(self):
        for f in (None, field(value="$0"), field(value="n/a"), field(value="")):
            d = decide(f)
            self.assertEqual((d.present, d.kind, d.age_state, d.decision_use, d.amount_seen_usd), (False, "none", "none", "none", None))
            self.assertFalse(d.used)
            self.check_schema(d)

    def test_fresh_bid_before_the_auction_is_used(self):
        d = decide(field(observed="2026-10-20T11:00:00Z"), [lot(auction=h.ts(2026, 10, 21, 15))])
        self.assertEqual((d.present, d.kind, d.age_state, d.decision_use, d.auction_state, d.auction_at), (True, "live", "fresh", "used", "upcoming", "2026-10-21"))
        self.assertEqual((d.age_s, d.amount_seen_usd, d.source, d.observed_at, d.max_age_h), (3600, 1900, "copart", "2026-10-20T11:00:00Z", 6))
        self.assertTrue(d.used)
        self.check_schema(d)

    def test_the_age_limit_is_inclusive_of_n_hours_and_strict_after(self):
        lots = [lot(auction=h.ts(2026, 10, 22, 15))]
        self.assertEqual(decide(field(observed="2026-10-20T06:00:00Z"), lots).decision_use, "used")             # exactly 6 h
        d = decide(field(observed="2026-10-20T05:59:59Z"), lots)                                                # 6 h and a second
        self.assertEqual((d.age_state, d.decision_use), ("stale", "ignored_stale"))
        self.check_schema(d)

    def test_a_stale_bid_is_not_used_and_the_amount_is_still_shown(self):
        d = decide(field(observed="2026-10-18T09:45:00Z"), [lot(auction=h.ts(2026, 10, 20, 20))])
        self.assertEqual((d.age_state, d.decision_use, d.amount_seen_usd, d.auction_state, d.kind), ("stale", "ignored_stale", 1900, "today", "live"))
        self.assertFalse(d.used)
        self.check_schema(d)

    def test_the_auction_day_has_begun_and_the_bid_is_from_before_it(self):
        now = h.ts(2026, 10, 20, 2, 0)
        lots = [lot(auction=h.ts(2026, 10, 20, 18))]
        d = decide(field(observed="2026-10-19T22:00:00Z"), lots, now)                                           # 4 h old: young enough, but from before the day
        self.assertEqual((d.age_s, d.age_state, d.decision_use), (4 * 3600, "stale", "ignored_stale"))
        d = decide(field(observed="2026-10-20T00:30:00Z"), lots, now)                                           # seen on the auction day itself: used
        self.assertEqual((d.age_state, d.decision_use), ("fresh", "used"))

    def test_a_bid_without_a_time_is_never_used(self):
        d = decide(field(observed=None), [lot(auction=h.ts(2026, 10, 21, 15))])
        self.assertEqual((d.age_state, d.decision_use, d.observed_at, d.age_s, d.kind), ("unknown", "ignored_unknown_age", None, None, "unknown"))
        self.assertEqual(d.amount_seen_usd, 1900)
        self.check_schema(d)
        # only when the claim has no time does the lot row's import time stand in (a lower bound too)
        d = decide(field(observed=None), [lot(auction=h.ts(2026, 10, 21, 15), imported=h.ts(2026, 10, 20, 10))])
        self.assertEqual((d.age_state, d.decision_use, d.observed_at), ("fresh", "used", "2026-10-20T10:00:00Z"))
        d = decide(field(observed=None, source="apiauctions"), [lot("copart", auction=h.ts(2026, 10, 21, 15), imported=h.ts(2026, 10, 20, 10))])
        self.assertEqual(d.decision_use, "ignored_unknown_age")          # another source's lot says nothing about this source's bid

    def test_after_the_auction_only_a_bid_seen_on_a_later_day_is_final(self):
        a = h.ts(2026, 10, 19, 18)
        d = decide(field(observed="2026-10-20T08:00:00Z"), [lot(auction=a)])
        # D13: the sold price is shown as kind final and never used
        self.assertEqual((d.kind, d.age_state, d.decision_use, d.auction_state), ("final", "stale", "ignored_stale", "past"))
        self.assertFalse(d.used)
        self.check_schema(d)
        d = decide(field(observed="2026-10-19T19:00:00Z"), [lot(auction=a)])                                    # seen on the day, after it began: may be mid-sale
        self.assertEqual((d.kind, d.age_state, d.decision_use), ("live", "stale", "ignored_stale"))
        d = decide(field(observed="2026-10-18T10:00:00Z"), [lot(auction=a)])
        self.assertEqual((d.age_state, d.decision_use), ("stale", "ignored_stale"))
        self.check_schema(d)

    def test_a_final_price_of_an_old_sale_is_history_not_a_bid(self):
        # The golden Camry's lot sold on 2026-07-20; "Bidding is already at $1,100, above this limit" was said about it three months later
        old = h.ts(2026, 7, 20, 18)
        d = decide(field(value="$1,100", observed="2026-07-21T08:00:00Z"), [lot(auction=old)])
        self.assertEqual((d.kind, d.age_state, d.decision_use, d.auction_state, d.amount_seen_usd), ("final", "stale", "ignored_stale", "past", 1100))
        self.assertFalse(d.used)
        self.check_schema(d)
        risks = bid.risks(d)
        self.assertEqual([r["code"] for r in risks], ["lot_past"])
        self.assertIn("final price", risks[0]["text"])
        profile = {"fields": {"current_bid": {"value": "$1,100"}, "make": {"value": "TOYOTA"}}}
        self.assertNotIn("current_bid", bid.strip_bid(profile, d)["fields"], "an ignored bid never reaches the pricing library")
        # D13: a final price is never used, however recent the sale and whatever the configured days
        edge = h.ts(2026, 10, 13, 18)
        self.assertEqual(decide(field(observed="2026-10-14T08:00:00Z"), [lot(auction=edge)]).decision_use, "ignored_stale")
        self.assertEqual(bid.decide(field(observed="2026-10-14T08:00:00Z"), [lot(auction=edge)], NOW, N, 30).decision_use, "ignored_stale")
        self.assertEqual(bid.decide(field(observed="2026-10-19T19:00:00Z"), [lot(auction=h.ts(2026, 10, 19, 18))], NOW, N, 0).decision_use, "ignored_stale", "0 days: never used")

    def test_an_unknown_auction_time_leaves_only_the_age_rule(self):
        d = decide(field(observed="2026-10-20T10:00:00Z"), [])
        self.assertEqual((d.kind, d.age_state, d.decision_use, d.auction_state, d.auction_at), ("unknown", "fresh", "used", "unknown", None))
        self.check_schema(d)
        d = decide(field(observed="2026-10-19T10:00:00Z"), [lot(auction=None)])
        self.assertEqual((d.age_state, d.decision_use), ("stale", "ignored_stale"))

    def test_the_lot_of_the_bids_own_source_gives_the_auction(self):
        lots = [lot("iaai", auction=h.ts(2026, 10, 25, 15), imported=h.ts(2026, 10, 19)), lot("copart", auction=h.ts(2026, 10, 21, 15), imported=h.ts(2026, 10, 1))]
        self.assertEqual(decide(field(), lots).auction_at, "2026-10-21")
        self.assertEqual(decide(field(source="apiauctions"), lots).auction_at, "2026-10-25")                  # no lot of its own: the newest with a time

    def test_amounts(self):
        for text, want in (("$1,900", 1900), ("1,900 USD", 1900), ("1899.5", 1900), ("0.5", 1), ("2.5", 3), ("1500", 1500)):
            self.assertEqual(decide(field(value=text)).amount_seen_usd, want, text)
        self.assertEqual([bid.round_half_away(x) for x in (0.5, 1.5, 2.5, 2.4, 0.49)], [1, 2, 3, 2, 0])

    def test_a_source_outside_the_contract_enum_is_null(self):
        d = decide(field(source="vin-central"))
        self.assertIsNone(d.source)
        self.check_schema(d)

    def test_the_clock_and_the_limit_are_inputs_not_constants(self):
        f = field(observed="2026-10-20T05:00:00Z")                     # 7 h old
        self.assertEqual(decide(f, n=6).decision_use, "ignored_stale")
        self.assertEqual(decide(f, n=8).decision_use, "used")
        self.assertEqual(decide(f, n=8).max_age_h, 8)
        self.assertEqual(decide(f, now=h.ts(2026, 10, 20, 11, 0), n=6).decision_use, "used")

    def test_random_decisions_are_consistent_with_the_schema_and_never_use_what_they_ignore(self):
        rng = random.Random(7)
        for _ in range(2000):
            now = h.ts(2026, 10, 20, rng.randint(0, 23), rng.choice([0, 30]))
            obs = None if rng.random() < 0.1 else (now - dt.timedelta(minutes=rng.randint(0, 60 * 24 * 5)))
            a = None if rng.random() < 0.2 else now + dt.timedelta(minutes=rng.randint(-60 * 30, 60 * 60))
            f = field(observed=resolver.iso_z(obs))
            d = decide(f, [lot(auction=a)] if a else [], now, rng.choice([1, 6, 24]))
            self.assertEqual(h.validate_ref("verdict.schema.json", "#/$defs/liveBid", d.to_dict()), [], d)
            if d.decision_use in ("ignored_stale", "ignored_unknown_age", "none"):
                self.assertFalse(d.used)
            if d.decision_use == "used":
                self.assertEqual(d.age_state, "fresh")
                self.assertIsNotNone(d.age_s)
                self.assertNotEqual(d.auction_state, "past")


class StripTests(unittest.TestCase):
    def profile(self):
        return {"vin": "X", "fields": {"current_bid": {"name": "current_bid", "value": "$1,900"}, "make": {"name": "make", "value": "TOYOTA"}}}

    def test_an_ignored_bid_leaves_the_profile_the_library_reads(self):
        p = self.profile()
        for use_bid in (decide(field(observed="2026-10-01T00:00:00Z")), decide(field(observed=None)), decide(None)):
            out = bid.strip_bid(p, use_bid)
            self.assertNotIn("current_bid", out["fields"])
            self.assertIn("make", out["fields"])
            self.assertIn("current_bid", p["fields"])                       # the caller's profile is not modified
        used = decide(field(observed="2026-10-20T11:30:00Z"))
        self.assertIs(bid.strip_bid(p, used), p)

    def test_a_closed_lots_final_price_never_reaches_the_library(self):
        final = decide(field(observed="2026-10-20T08:00:00Z"), [lot(auction=h.ts(2026, 10, 19, 18))])
        self.assertNotIn("current_bid", bid.strip_bid(self.profile(), final)["fields"])


class RiskTests(unittest.TestCase):
    def test_texts_and_codes(self):
        stale = decide(field(observed="2026-10-18T09:45:00Z"), [lot(auction=h.ts(2026, 10, 21, 20))])
        r = bid.risks(stale)
        self.assertEqual([x["code"] for x in r], ["bid_stale"])
        self.assertEqual(r[0]["text"], "The last bid we saw, $1,900, is 2 days old, so it is not used. Check the live bid before you bid.")
        self.assertEqual(r[0]["vars"]["age_s"], stale.age_s)
        self.assertEqual(r[0]["vars"]["max_age_h"], 6)
        unknown = bid.risks(decide(field(observed=None)))
        self.assertEqual([x["code"] for x in unknown], ["bid_age_unknown"])
        self.assertIn("do not know when it was seen", unknown[0]["text"])
        self.assertEqual(bid.risks(decide(field(observed="2026-10-20T11:00:00Z"), [lot(auction=h.ts(2026, 10, 21, 15))])), [])
        self.assertEqual(bid.risks(decide(None)), [])
        past = bid.risks(decide(field(observed="2026-10-20T08:00:00Z"), [lot(auction=h.ts(2026, 10, 19, 18))]))
        self.assertEqual([x["code"] for x in past], ["lot_past"])
        self.assertIn("final price", past[0]["text"])
        past_stale = bid.risks(decide(field(observed="2026-10-19T19:00:00Z"), [lot(auction=h.ts(2026, 10, 19, 18))]))
        self.assertEqual([x["code"] for x in past_stale], ["bid_stale", "lot_past"])
        self.assertIn("the auction has ended", past_stale[0]["text"])

    def test_age_words(self):
        self.assertEqual([bid.age_words(s) for s in (0, 59, 60, 3599, 3600, 7200, 47 * 3600, 48 * 3600, 5 * 86400, None)],
                         ["1 minute", "1 minute", "1 minute", "59 minutes", "1 hour", "2 hours", "47 hours", "2 days", "5 days", "an unknown time"])


if __name__ == "__main__":
    unittest.main()
