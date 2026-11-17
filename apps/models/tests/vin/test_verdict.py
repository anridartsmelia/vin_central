"""The verdict (ported from vinoracle/verdict.py and its tests), the max-bid block and 'not validated'. Every verdict is checked against schemas/verdict.schema.json."""
from __future__ import annotations

import json
import os
import unittest
from pathlib import Path

from platform_models.server.vin import answer, bid, maxbid, resolver, validation, verdict
from . import helpers as h

NOW = h.ts(2026, 10, 20, 12, 0)


def profile(make="TOYOTA", model="Camry", year=2014, km=150000, damage=None, **fields):
    fs = {k: resolver.Field(k, v, "copart", [resolver.Claim("copart", v, "2026-10-20T11:00:00Z")]) for k, v in fields.items()}
    return resolver.Profile(vin="4T1BF1FK2EU336816", found=True, fields=fs, make=make, model=model, year=year, mileage_km=km, damage=damage)


def live(value=None, observed="2026-10-20T11:00:00Z", auction=h.ts(2026, 10, 21, 15), n=6.0):
    f = None if value is None else resolver.Field("current_bid", value, "copart", [resolver.Claim("copart", value, observed)])
    return bid.decide(f, [resolver.Lot("copart", None, auction)] if auction else [], NOW, n)


def build(est_, lv=None, prof=None, forecasts=None, why=None, lang="en"):
    v = verdict.from_estimate(prof or profile(), forecasts or {}, est_, why, lv or live(), lang)
    errs = h.validate("verdict.schema.json", v)
    assert not errs, (errs, v)
    return v


class HeadlineTests(unittest.TestCase):
    def test_the_headline_max_bid_is_the_librarys_and_a_fresh_bid_below_it_gives_headroom(self):
        v = build(h.est(repair=500), live("$900"))
        self.assertEqual((v["call"], v["headline_code"], v["max_bid"], v["current_bid"], v["headroom"]), ("bid", "bid_above_current", 1628, 900, 728))
        self.assertEqual(v["headline"], "Bid up to $1,628 — $728 above the current bid")
        self.assertEqual(v["headline_vars"], {"max": 1628, "current": 900, "room": 728})
        self.assertEqual((v["repair_used"], v["repair_source"], v["source"], v["snapshot"], v["resale"]), (500, "you entered it", "prices", "2026-10-11T09-07Z", 6410))
        self.assertEqual(v["reasons"][0], "A car like this resells for about $6,410 in Rustavi when it is expected to sell (2027-04-15).")
        self.assertEqual(v["reason_codes"][0]["code"], "resale")
        self.assertEqual(v["live_bid"]["decision_use"], "used")
        self.assertEqual(v["validation"], {"status": "validated", "rests_on": ["resale"], "unvalidated": []})

    def test_stop_at_the_limit_and_walk_away_need_a_used_bid(self):
        v = build(h.est(repair=500), live("$1,628"))
        self.assertEqual((v["call"], v["headline_code"], v["headroom"]), ("no-bid", "stop_at_limit", 0))
        self.assertIn("reached our $1,628 limit", v["headline"])
        self.assertNotIn("above", v["headline"])
        v = build(h.est(repair=500), live("$2,000"))
        self.assertEqual((v["call"], v["headline_code"], v["headroom"]), ("no-bid", "walk_away", -372))
        self.assertIn("Walk away", v["headline"])

    def test_no_bid_at_all(self):
        v = build(h.est(repair=500), live(None))
        self.assertEqual((v["headline_code"], v["current_bid"], v["headroom"], v["live_bid"]["age_state"]), ("bid_up_to", None, None, "none"))
        self.assertEqual(v["headline_vars"], {"max": 1628, "current": None, "room": None})

    def test_a_stale_or_ageless_bid_never_says_walk_away(self):
        for lv in (live("$99,999", observed="2026-10-18T09:45:00Z"), live("$99,999", observed=None), live("$99,999", observed="2026-10-19T19:00:00Z", auction=h.ts(2026, 10, 19, 18))):
            v = build(h.est(repair=500), lv)
            self.assertEqual((v["call"], v["headline_code"], v["current_bid"], v["headroom"]), ("bid", "bid_up_to", None, None), lv)
            self.assertEqual(v["live_bid"]["amount_seen_usd"], 99999)                 # shown, so a person can judge it
            self.assertNotEqual(v["live_bid"]["decision_use"], "used")
            self.assertTrue(any(r["code"] in ("bid_stale", "bid_age_unknown") for r in v["risks"]), v["risks"])

    def test_a_final_price_after_the_auction_is_shown_and_never_drives_the_headline(self):
        # D13: a sold price is not a live bid: no walk_away / bid_above_current, no headroom
        v = build(h.est(repair=500), live("$2,000", observed="2026-10-20T08:00:00Z", auction=h.ts(2026, 10, 19, 18)))
        self.assertNotIn(v["headline_code"], ("walk_away", "stop_at_limit", "bid_above_current"))
        self.assertEqual((v["current_bid"], v["headroom"], v["live_bid"]["decision_use"], v["live_bid"]["kind"]), (None, None, "ignored_stale", "final"))
        self.assertEqual(v["live_bid"]["amount_seen_usd"], 2000)
        self.assertTrue(any(r["code"] == "lot_past" and "final price" in r["text"] for r in v["risks"]))

    def test_we_need_the_repair_cost_and_never_guess_it(self):
        v = build(h.est(repair=None))
        self.assertEqual((v["call"], v["headline_code"], v["max_bid"]), ("unknown", "need_repair", None))
        self.assertEqual(v["headline"], "We need the repair cost before we can bid")
        self.assertTrue(any("$2,128" in r for r in v["reasons"]), v["reasons"])
        self.assertEqual(v["resale"], 6410)

    def test_a_car_that_cannot_make_money_is_no_bid_not_unknown(self):
        e = h.est(repair=9000, usable=False)
        e["max_bid"]["blocking"] = ["The costs exceed the forecast resale price. There is no bid at which this car makes money."]
        v = build(e)
        self.assertEqual((v["call"], v["headline_code"], v["max_bid"]), ("no-bid", "no_bid", None))

    def test_cannot_value_is_a_stable_reason_about_the_car(self):
        v = build({"ok": False, "reason": "the model is not known; give the model to price this car"}, why="the model is not known; give the model to price this car")
        self.assertEqual((v["call"], v["headline_code"]), ("unknown", "cannot_value"))
        self.assertIn("model is not known", v["reasons"][-1])
        e = h.est(repair=500)
        e["targets"]["resale"] = {"target": "resale", "ok": False, "reason": "no sales of this unit"}
        v = build(e)
        self.assertEqual(v["headline_code"], "cannot_value")
        self.assertIn("no sales of this unit", v["reasons"][-1])
        self.assertEqual(build(None, why=None)["headline_code"], "cannot_value")

    def test_warming_is_not_a_headline(self):
        self.assertNotIn("warming", verdict.HEADLINE_CODES)

    def test_not_a_car(self):
        p = profile(make="HINO")
        p.is_car, p.not_a_car_reason = False, "make 'HINO' is not a passenger car this system prices"
        v = verdict.not_a_car(p, live(), "ka")
        self.assertEqual(h.validate("verdict.schema.json", v), [], v)
        self.assertEqual((v["call"], v["headline_code"], v["max_bid"], v["lang"], v["text_lang"]), ("unknown", "not_a_car", None, "ka", "en"))
        self.assertIn("HINO", v["reasons"][0])

    def test_the_language_is_recorded_and_the_sentences_stay_english(self):
        v = build(h.est(repair=500), lang="ka")
        self.assertEqual((v["lang"], v["text_lang"]), ("ka", "en"))
        self.assertEqual(build(h.est(repair=500), lang="xx")["lang"], "en")
        for r in v["risks"] + v["reason_codes"]:
            self.assertEqual(r["text_lang"], "en")


class RiskTests(unittest.TestCase):
    def codes(self, v):
        return [r["code"] for r in v["risks"]]

    def test_damage_title_mileage(self):
        v = build(h.est(repair=500), prof=profile(damage="FRONT END", title="REBUILT JUNK", km=300000))
        self.assertEqual(self.codes(v), ["damage", "title_branded", "high_mileage"])
        v = build(h.est(repair=500), prof=profile(damage="FIRE"))
        self.assertEqual(self.codes(v), ["damage_severe"])
        self.assertEqual(v["risks"][0]["level"], "warn")

    def test_the_segments_direction(self):
        fall = {"volume": {"ok": True, "data": {"segment": "sedan", "direction": "falling", "change_pct": -12.5}}}
        rise = {"volume": {"ok": True, "data": {"segment": "sedan", "direction": "rising", "change_pct": 8.0}}}
        v = build(h.est(repair=500), forecasts=fall)
        self.assertEqual(self.codes(v), ["segment_falling"])
        self.assertEqual(v["risks"][0]["vars"], {"segment": "sedan", "pct": 12.5})
        v = build(h.est(repair=500), forecasts=rise)
        self.assertIn("segment_rising", [r["code"] for r in v["reason_codes"]])
        self.assertEqual(self.codes(build(h.est(repair=500), forecasts={"volume": {"ok": False, "data": None, "reason": "x"}})), [])

    def test_the_engines_flags_and_coverage(self):
        v = build(h.est(repair=500, flags=["extrapolation_warning", "external_event_open"]))
        self.assertEqual(self.codes(v), ["rule_change"])
        v = build(h.est(repair=500, covered=False))
        self.assertEqual(self.codes(v), ["outside_coverage"])
        self.assertIn("thin_data", v["risks"][0]["text"])
        self.assertEqual(v["risks"][0]["vars"], {"code": "thin_data", "reason": "Too few sales for this unit."})

    def test_a_thin_basis_is_said(self):
        ram = h.est(repair=500, unit="RAM 1500", generation="unknown", unit_sales=1)
        v = build(ram)
        self.assertEqual(v["risks"][0]["code"], "thin_whole_few")
        self.assertEqual(v["risks"][0]["level"], "warn")
        self.assertIn("whole model RAM 1500", v["risks"][0]["text"])
        self.assertIn("1 company sale", v["risks"][0]["text"])
        self.assertEqual(verdict.thin({"unit": "LAND ROVER Discovery Sport", "generation": "unknown", "unit_sales": 40})[0], "thin_whole")
        self.assertEqual(verdict.thin({"unit": "CHEVROLET Malibu [Gen 7]", "generation": "Gen 7", "unit_sales": 3})[0], "thin_few")
        self.assertIsNone(verdict.thin({"unit": "TOYOTA Camry [XV50]", "generation": "XV50", "unit_sales": 900}))
        self.assertIsNone(verdict.thin({"unit": "X", "generation": "unknown", "unit_sales": 0}))

    def test_rough_notes(self):
        v = build(h.est(repair=500, rough=[{"code": "few_comparables", "text": "only 3 comparable cars"}]))
        self.assertEqual(self.codes(v), ["rough"])
        self.assertEqual(v["risks"][0]["vars"], {"rough": "few_comparables", "text": "only 3 comparable cars"})

    def test_the_bid_risks_ride_with_the_others(self):
        v = build(h.est(repair=500), live("$1,900", observed="2026-10-18T09:45:00Z"), prof=profile(damage="FRONT END"))
        self.assertEqual(self.codes(v), ["damage", "bid_stale"])


class ValidationTests(unittest.TestCase):
    def test_the_headline_rests_on_resale_and_the_deal_on_resale_and_auction(self):
        t = h.est(repair=500)["targets"]
        self.assertEqual(validation.derive(t, validation.HEADLINE), {"status": "validated", "rests_on": ["resale"], "unvalidated": []})
        d = validation.derive(t, validation.DEAL)
        self.assertEqual(d["status"], "not_validated")
        self.assertEqual(d["unvalidated"], [{"target": "auction", "reason_code": "no_valid_split", "n_truth": 92, "n_splits": 0}])
        self.assertEqual(h.validate_ref("max-bid.schema.json", "#/$defs/validation", d), [])

    def test_the_four_reasons(self):
        t = h.est(repair=500)["targets"]
        t["resale"]["champion"] = None
        self.assertEqual(validation.derive(t, ["resale"])["unvalidated"], [{"target": "resale", "reason_code": "no_champion", "n_truth": 33275, "n_splits": 17}])
        t = h.est(repair=500, resale_provisional=True)["targets"]
        self.assertEqual(validation.derive(t, ["resale"])["unvalidated"][0]["reason_code"], "no_valid_split")
        t["resale"].pop("backtest")
        v = validation.derive(t, ["resale"])
        self.assertEqual((v["status"], v["unvalidated"]), ("not_tested", [{"target": "resale", "reason_code": "not_tested"}]))
        t = h.est(repair=500)["targets"]
        t["auction"] = {"target": "auction", "ok": False, "reason": "x"}
        self.assertEqual(validation.derive(t, ["auction"])["status"], "not_tested")
        self.assertEqual(validation.derive(t, ["resale", "auction"])["status"], "not_tested")       # every unvalidated target has no test at all
        t["resale"]["champion"] = None
        self.assertEqual(validation.derive(t, ["resale", "auction"])["status"], "not_validated")     # a mix: not_validated
        self.assertEqual(validation.derive(None, ["resale"])["status"], "not_tested")

    def test_the_baseline_payloads_when_they_are_on_this_host(self):
        base = Path(os.environ.get("BASELINE_DIR", Path.home() / "platform" / "baseline")) / "vins100"
        if not base.exists():
            self.skipTest("no baseline directory on this machine")
        n = resale_ok = deal_flagged = 0
        for f in sorted(base.glob("*.json")):
            d = json.loads(f.read_text())
            if not d.get("ok"):
                continue
            n += 1
            resale_ok += validation.derive(d["targets"], validation.HEADLINE)["status"] == "validated"
            dv = validation.derive(d["targets"], validation.DEAL)
            deal_flagged += dv["status"] == "not_validated" and dv["unvalidated"] == [{"target": "auction", "reason_code": "no_valid_split", "n_truth": 92, "n_splits": 0}]
        self.assertGreater(n, 80)
        self.assertEqual(resale_ok, n)          # the headline never carries the auction flag
        self.assertEqual(deal_flagged, n)       # the deal always does, with the numbers the contract states (92 truth rows, 0 valid splits)


class MaxBidBlockTests(unittest.TestCase):
    def check(self, part):
        self.assertTrue(part["ok"], part)
        self.assertEqual(h.validate("max-bid.schema.json", part["data"]), [], part["data"])
        return part["data"]

    def test_usable_without_an_engine_figure(self):
        d = self.check(maxbid.part(h.est(repair=500)))
        self.assertEqual((d["usable"], d["max_bid"], d["basis"], d["before_repair"], d["months_to_sell"]), (True, 1628, "vinprice_champion", 2128, 3.2))
        self.assertEqual(d["reference"], {"source": "price_engine", "label_code": "price_engine_reference", "issued": False, "max_bid": None, "resale_central": None,
                                          "resale_low": None, "delta_pct": None, "coverage": {"covered": True, "code": None}})
        self.assertEqual(d["validation"]["rests_on"], ["resale"])

    def test_not_usable_is_null_and_says_why(self):
        d = self.check(maxbid.part(h.est(repair=None)))
        self.assertEqual((d["usable"], d["max_bid"]), (False, None))
        self.assertTrue(d["blocking"])

    def test_the_engine_figure_is_the_same_formula_on_the_engines_resale(self):
        e = h.est(repair=500, engine_issued=True, engine_central=6000, engine_low=5500, unit="TOYOTA Camry [XV50]")
        d = self.check(maxbid.part(e))
        ref = d["reference"]
        self.assertTrue(ref["issued"])
        self.assertEqual((ref["resale_central"], ref["resale_low"]), (6000, 5500))
        self.assertIsInstance(ref["max_bid"], int)
        self.assertEqual(ref["delta_pct"], round((1628 - ref["max_bid"]) / ref["max_bid"] * 100, 1))

    def test_an_engine_figure_without_a_repair_is_not_a_bid(self):
        e = h.est(repair=None, engine_issued=True, engine_central=6000, engine_low=5500)
        ref = self.check(maxbid.part(e))["reference"]
        self.assertTrue(ref["issued"])
        self.assertIsNone(ref["max_bid"])
        self.assertIsNone(ref["delta_pct"])

    def test_not_ok_without_a_champion(self):
        e = h.est(repair=500)
        e["targets"]["resale"] = {"target": "resale", "ok": False, "reason": "no sales of this unit"}
        p = maxbid.part(e)
        self.assertEqual(p, {"ok": False, "reason": "no sales of this unit"})                # no `data` key: null is not a max-bid block
        self.assertEqual(maxbid.part(None, "why")["reason"], "why")
        self.assertFalse(maxbid.part({"ok": False})["ok"])


class AnswerBlockTests(unittest.TestCase):
    def test_match_reads_the_librarys_identity(self):
        p = profile()
        m = answer.match_block(p, h.est(repair=500), ("sedan", 900))
        self.assertEqual(m, {"ok": True, "unit": "TOYOTA Camry [XV50]", "model_key": "TOYOTA Camry", "generation": "XV50", "reason": "", "sales_behind": 900, "segment": "sedan"})
        m = answer.match_block(p, h.est(repair=500, unit="RAM 1500", generation="unknown", unit_sales=1), (None, 1))
        self.assertFalse(m["ok"])
        self.assertIn("whole model RAM 1500", m["reason"])
        self.assertIn("1 company sale,", m["reason"])
        m = answer.match_block(p, h.est(repair=500, unit_sales=0), (None, 0))
        self.assertFalse(m["ok"])
        self.assertIn("has ever sold", m["reason"])
        np_ = profile()
        np_.is_car, np_.not_a_car_reason = False, "no make recorded"
        self.assertEqual(answer.match_block(np_, None, (None, 0))["reason"], "no make recorded")

    def test_the_price_path_is_the_librarys_curve(self):
        self.assertEqual(answer.price_path_block(h.est(repair=500))["data"]["months"], ["2026-11-01", "2026-12-01"])
        self.assertFalse(answer.price_path_block(None)["ok"])

    def test_plain_makes_numpy_json_safe(self):
        import numpy as np
        import pandas as pd
        out = answer.plain({"a": np.int64(3), "b": np.float64(2.5), "c": float("nan"), "d": [np.bool_(True), pd.Timestamp("2026-10-20")], "e": {1: (1, 2)}, "f": np.array([1, 2]),
                            "g": float("inf")})
        self.assertEqual(out, {"a": 3, "b": 2.5, "c": None, "d": [True, "2026-10-20T00:00:00"], "e": {"1": [1, 2]}, "f": [1, 2], "g": None})
        json.dumps(out, allow_nan=False)


if __name__ == "__main__":
    unittest.main()
