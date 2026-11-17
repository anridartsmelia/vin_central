"""The three /m/vin routes through the production stack (assertion, gate, error envelope, facts headers), with the database, the pricing and the library's
date rule replaced by canned ones. Every answer is checked against the contract schemas."""
from __future__ import annotations

import unittest
from unittest import mock

import psycopg

from platform_models.server import hotswap, limits
from platform_models.server.vin import config, db, facts, forecasts, pricing, resolver, routes
from . import helpers as h

NOW = h.ts(2026, 10, 20, 12, 0)
VIN = "4T1BF1FK2EU336816"


def make_profile(bid_observed="2026-10-20T11:00:00Z", bid="$1,900", make="TOYOTA", model="Camry"):
    claims = {"make": [("nhtsa", make, "2026-09-07T02:10:00")], "model": [("nhtsa", model, "2026-09-07T02:10:00")], "year": [("nhtsa", "2014", "2026-09-07T02:10:00")],
              "mileage": [("copart", "121,375 mi", "2026-09-07T02:10:00")], "primary_damage": [("copart", "FRONT END", "2026-09-07T02:10:00")]}
    if bid:
        claims["current_bid"] = [("copart", bid, bid_observed)]
    return resolver.profile_from_row(VIN, h.view_row(VIN, claims, year=2014, make=make, model=model), h.oracle_trust_order())


class FakePricer:
    def __init__(self, outcome=None):
        self.calls = []
        self.outcome = outcome

    def price(self, car, *, repair, as_of):
        self.calls.append({"car": car, "repair": repair, "as_of": as_of})
        if self.outcome is not None:
            o = self.outcome
            return o(car, repair) if callable(o) else o
        return pricing.Priced("ok", car=car, estimate=h.est(repair=repair), seconds=0.4)


class Base(unittest.TestCase):
    def setUp(self):
        config.set_for_tests(config.Settings())
        self.undo = h.ready_store()
        self.world = {"profile": make_profile(), "lots": [resolver.Lot("copart", h.ts(2026, 10, 20, 10), h.ts(2026, 10, 21, 15))]}
        self.pricer = FakePricer()
        pricing.set_pricer(self.pricer)
        self.patches = [
            mock.patch.object(resolver, "resolve_with_lots", side_effect=self._resolve),
            mock.patch.object(pricing, "check_as_of", side_effect=self._check_as_of),
            mock.patch.object(pricing, "build_car", side_effect=lambda pdict, ov: {"vin": pdict["vin"], "has_bid": "current_bid" in pdict["fields"], "overrides": ov,
                                                                                    "resolution": {"refused": None}}),
            mock.patch.object(routes, "NOW", lambda: NOW),
            mock.patch.object(facts, "lot_import_dates", return_value={"copart": "2026-09-07", "iaai": "2026-07-26"}),
            mock.patch.object(forecasts, "for_unit", return_value={k: forecasts.part(False, reason="stub") for k in ("duration", "outlook", "volume")}),
            mock.patch.object(forecasts, "segment_of", return_value="sedan"),
            mock.patch.object(forecasts, "sales_behind", return_value=900),
        ]
        for p in self.patches:
            p.start()
        self.client, self.call = h.vin_app()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        pricing.set_pricer(None)
        config.set_for_tests(None)
        self.undo()

    def _resolve(self, vin):
        p = self.world["profile"]
        return (None, []) if p is None else (p, self.world["lots"])

    def _check_as_of(self, as_of):
        import pandas as pd
        if as_of == "banana":
            raise ValueError("as_of 'banana' is not a date; give it as YYYY-MM-DD")
        if as_of and as_of < "2026-10-13":
            raise ValueError("as_of 2020-01-01 falls inside the data, which runs to 2026-10-12; the earliest date this page prices for is 2026-10-13 (an earlier date would refit)")
        return pd.Timestamp(as_of or "2026-10-20")


class AnswerTests(Base):
    def test_the_answer_is_the_contracts(self):
        self.world["profile"] = make_profile(bid="$900")
        r, rid = self.call(f"/m/vin/{VIN}?repair=500&as_of=2026-10-20")
        self.assertEqual(r.status_code, 200, r.text)
        b = r.json()
        self.assertEqual(h.validate("vin-answer.schema.json", b), [], b)
        self.assertEqual(sorted(b), sorted(["profile", "asof", "snapshot", "match", "forecasts", "price_path", "max_bid", "verdict", "prices", "deal_validation", "meta"]))
        self.assertEqual((b["verdict"]["headline_code"], b["verdict"]["max_bid"], b["max_bid"]["data"]["max_bid"]), ("bid_above_current", 1628, 1628))      # one number
        self.assertEqual(b["verdict"]["validation"], b["max_bid"]["data"]["validation"])
        self.assertEqual(b["deal_validation"]["status"], "not_validated")
        m = b["meta"]
        self.assertEqual((m["contract"], m["snapshot_set_id"], m["snapshot"], m["as_of"], m["data_as_of"], m["served_from"], m["rid"]),
                         ("answer/v1", 1, "2026-10-11T09-07Z", "2026-10-20", "2026-10-12", "computed", rid))
        self.assertEqual(m["data_dates"], {"sales_through": "2026-10-12", "central_as_of": "2026-10-19", "copart_import": "2026-09-07", "iaai_import": "2026-07-26", "myauto_import": None})
        self.assertEqual(m["freshness"], {"status": "stale", "age_days": 8})
        self.assertEqual((b["asof"], b["snapshot"]), (m["data_as_of"], m["snapshot"]))                      # the legacy names, kept for one release
        self.assertEqual(b["match"]["unit"], "TOYOTA Camry [XV50]")
        h_ = r.headers
        self.assertEqual((h_["x-snapshot-set-id"], h_["x-snapshot"], h_["x-data-as-of"], h_["x-as-of"], h_["x-served-from"], h_["x-request-id"]),
                         ("1", "2026-10-11T09-07Z", "2026-10-12", "2026-10-20", "computed", rid))

    def test_a_fresh_bid_is_used_and_reaches_the_library(self):
        r, _ = self.call(f"/m/vin/{VIN}?repair=500")
        b = r.json()
        self.assertEqual((b["verdict"]["live_bid"]["decision_use"], b["verdict"]["current_bid"], b["verdict"]["headroom"]), ("used", 1900, -272))
        self.assertEqual(b["verdict"]["headline_code"], "walk_away")
        self.assertTrue(self.pricer.calls[0]["car"]["has_bid"])

    def test_a_stale_bid_is_shown_not_used_and_removed_from_the_car_sent_to_the_library(self):
        self.world["profile"] = make_profile(bid_observed="2026-10-17T10:00:00Z", bid="$99,999")
        r, _ = self.call(f"/m/vin/{VIN}?repair=500")
        b = r.json()
        self.assertEqual(h.validate("vin-answer.schema.json", b), [], b)
        self.assertEqual((b["verdict"]["headline_code"], b["verdict"]["current_bid"], b["verdict"]["headroom"]), ("bid_up_to", None, None))
        self.assertEqual((b["verdict"]["live_bid"]["decision_use"], b["verdict"]["live_bid"]["amount_seen_usd"], b["verdict"]["live_bid"]["age_state"]), ("ignored_stale", 99999, "stale"))
        self.assertIn("bid_stale", [x["code"] for x in b["verdict"]["risks"]])
        self.assertFalse(self.pricer.calls[0]["car"]["has_bid"])                       # it cannot floor the auction draws of the deal
        self.assertIn("current_bid", b["profile"]["fields"])                           # still shown in the profile

    def test_an_ageless_bid_is_never_walk_away(self):
        self.world["profile"] = make_profile(bid_observed=None, bid="$99,999")
        self.world["lots"] = []
        b = self.call(f"/m/vin/{VIN}?repair=500")[0].json()
        self.assertEqual((b["verdict"]["headline_code"], b["verdict"]["live_bid"]["decision_use"]), ("bid_up_to", "ignored_unknown_age"))
        self.assertIn("bid_age_unknown", [x["code"] for x in b["verdict"]["risks"]])

    def test_overrides_reach_the_car(self):
        self.call(f"/m/vin/{VIN}?repair=500&mileage_km=88000&year=2016")
        self.assertEqual(self.pricer.calls[0]["car"]["overrides"], {"mileage_km": 88000.0, "year": 2016})
        self.assertEqual(self.pricer.calls[0]["repair"], 500)

    def test_no_repair_is_need_repair_with_a_200(self):
        r, _ = self.call(f"/m/vin/{VIN}")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["verdict"]["headline_code"], "need_repair")

    def test_a_car_the_library_refuses_is_cannot_value_with_its_reason(self):
        self.pricer.outcome = pricing.Priced("refused", car={"vin": VIN}, why="the model is not known; give the model to price this car", seconds=0.0)
        r, _ = self.call(f"/m/vin/{VIN}")
        b = r.json()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(h.validate("vin-answer.schema.json", b), [], b)
        self.assertEqual((b["verdict"]["headline_code"], b["max_bid"]["ok"], b["prices"]["ok"]), ("cannot_value", False, False))
        self.assertIn("model is not known", b["verdict"]["reasons"][-1])
        self.assertNotIn("deal_validation", b)

    def test_not_a_car_is_a_verdict_and_prices_nothing(self):
        self.world["profile"] = make_profile(make="FRHT", model="CASCADIA")
        r, _ = self.call(f"/m/vin/{VIN}")
        b = r.json()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(h.validate("vin-answer.schema.json", b), [], b)
        self.assertEqual((b["verdict"]["headline_code"], b["profile"]["is_car"]), ("not_a_car", False))
        self.assertEqual(self.pricer.calls, [])

    def test_the_language_is_recorded(self):
        self.assertEqual(self.call(f"/m/vin/{VIN}?repair=500&lang=ka")[0].json()["verdict"]["lang"], "ka")
        r, _ = self.call(f"/m/vin/{VIN}?lang=de")
        self.assertEqual((r.status_code, r.json()["code"]), (422, "validation_failed"))


class ErrorStateTests(Base):
    def envelope(self, r, rid, status, code):
        self.assertEqual(r.status_code, status, r.text)
        b = r.json()
        self.assertEqual((b["code"], b["statusCode"], b["rid"]), (code, status, rid))
        self.assertEqual(h.validate("error.schema.json", b), [], b)
        self.assertNotIn("x-snapshot-set-id", r.headers)                # the facts ride on answers only
        return b

    def test_vin_not_found(self):
        self.world["profile"] = None
        r, rid = self.call(f"/m/vin/{VIN}")
        b = self.envelope(r, rid, 404, "vin_not_found")
        self.assertEqual(b["params"], {"vin": VIN})
        for path in (f"/m/vin/{VIN}/profile", f"/m/vin/{VIN}/prices"):
            r, rid = self.call(path)
            self.envelope(r, rid, 404, "vin_not_found")

    def test_a_bad_vin(self):
        for bad in ("12345", "ABC-DEF", "1" * 18):
            r, rid = self.call(f"/m/vin/{bad}")
            b = self.envelope(r, rid, 422, "validation_failed")
            self.assertEqual(b["details"][0]["field"], "vin")

    def test_as_of_states(self):
        r, rid = self.call(f"/m/vin/{VIN}?as_of=banana")
        b = self.envelope(r, rid, 422, "as_of_invalid")
        r, rid = self.call(f"/m/vin/{VIN}?as_of=2020-01-01")
        b = self.envelope(r, rid, 422, "as_of_before_data")
        self.assertEqual(b["params"], {"earliest": "2026-10-13"})
        r, rid = self.call(f"/m/vin/{VIN}/prices?as_of=banana")
        self.envelope(r, rid, 422, "as_of_invalid")
        self.assertEqual(self.pricer.calls, [])

    def test_query_values_out_of_range(self):
        for q in ("repair=-1", "mileage_km=0", "year=1900", "year=2100"):
            r, rid = self.call(f"/m/vin/{VIN}?{q}")
            self.envelope(r, rid, 422, "validation_failed")

    def test_warming_is_a_202_and_never_a_verdict(self):
        self.pricer.outcome = pricing.Priced("warming", car={"vin": VIN}, estimate=h.est(warming=True), seconds=0.1, reason_code="fits_loading", retry_after_s=3)
        r, rid = self.call(f"/m/vin/{VIN}?repair=500&as_of=2026-10-20&lang=ka")
        self.assertEqual(r.status_code, 202, r.text)
        b = r.json()
        self.assertEqual(h.validate("job-accepted.schema.json", b), [], b)
        self.assertEqual((b["status"], b["reason_code"], b["rid"], b["snapshot_set_id"], b["retry_after_s"]), ("warming", "fits_loading", rid, 1, 3))
        self.assertEqual(r.headers["retry-after"], "3")
        self.assertEqual(b["result_url"], f"/api/m/vin/{VIN}?repair=500&as_of=2026-10-20&lang=ka")
        self.assertNotIn("verdict", b)
        self.assertNotIn("x-snapshot-set-id", r.headers)

    def test_a_job_makes_it_pending_with_a_location(self):
        self.pricer.outcome = pricing.Priced("pending", car={"vin": VIN}, job_id="j48213", retry_after_s=2, eta_s=7, queue_position=1)
        r, _ = self.call(f"/m/vin/{VIN}/prices?repair=500")
        self.assertEqual(r.status_code, 202)
        b = r.json()
        self.assertEqual(h.validate("job-accepted.schema.json", b), [], b)
        self.assertEqual((b["kind"], b["queue"], b["eta_s"], b["queue_position"], b["poll_after_ms"]), ("price.estimate", "estimate", 7, 1, 1500))
        self.assertEqual((b["status"], b["job_id"], b["status_url"]), ("pending", "j48213", "/api/jobs/j48213"))
        self.assertEqual(r.headers["location"], "/api/jobs/j48213")
        self.assertTrue(b["result_url"].startswith("/api/m/vin/"))

    def test_busy_is_503_with_retry_after(self):
        self.pricer.outcome = pricing.Priced("busy", car={"vin": VIN}, why="the pricing pool already has 4 cars waiting", retry_after_s=3)
        r, rid = self.call(f"/m/vin/{VIN}?repair=500")
        b = self.envelope(r, rid, 503, "busy")
        self.assertEqual(b["retry_after_s"], 3)
        self.assertEqual(r.headers["retry-after"], "3")
        self.assertNotIn("pool", r.text)

    def test_an_unexpected_failure_is_a_500_without_its_cause(self):
        self.pricer.outcome = pricing.Priced("error", car={"vin": VIN}, why="KeyError: 'secret detail'")
        r, rid = self.call(f"/m/vin/{VIN}?repair=500")
        self.envelope(r, rid, 500, "internal_error")
        self.assertNotIn("secret", r.text)

    def test_the_store_not_loaded_is_503_models_unavailable(self):
        hotswap.HOLDER.store = None
        for path in (f"/m/vin/{VIN}", f"/m/vin/{VIN}/profile", f"/m/vin/{VIN}/prices"):
            r, rid = self.call(path)
            self.envelope(r, rid, 503, "models_unavailable")

    def test_the_assertion_and_the_scope_are_still_required(self):
        r, rid = self.call(f"/m/vin/{VIN}", role=None)
        self.envelope(r, rid, 401, "assertion_missing")
        for role in ("expert", "admin", "superadmin"):
            self.assertEqual(self.call(f"/m/vin/{VIN}/profile", role)[0].status_code, 200, role)
        self.assertEqual(self.pricer.calls, [])


class ProfileAndPricesTests(Base):
    def test_profile_is_the_profile_alone(self):
        r, rid = self.call(f"/m/vin/{VIN}/profile")
        b = r.json()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(sorted(b), ["meta", "profile"])
        self.assertEqual(h.validate("meta.schema.json", b["meta"]), [])
        self.assertEqual((b["profile"]["vin"], b["profile"]["make"], b["profile"]["found"]), (VIN, "TOYOTA", True))
        self.assertEqual(b["profile"]["fields"]["current_bid"]["claims"][0]["observed_at"], "2026-10-20T11:00:00Z")
        self.assertEqual(self.pricer.calls, [])
        self.assertEqual(r.headers["x-snapshot-set-id"], "1")

    def test_a_lower_case_vin_in_the_path_is_the_same_car(self):
        r, _ = self.call(f"/m/vin/{VIN.lower()}/profile")
        self.assertEqual((r.status_code, r.json()["profile"]["vin"]), (200, VIN))

    def test_prices_is_the_prices_member_with_its_meta(self):
        r, _ = self.call(f"/m/vin/{VIN}/prices?repair=500&as_of=2026-10-20")
        b = r.json()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(sorted(b), ["car", "deal_validation", "error", "estimate", "meta", "ok", "seconds"])
        self.assertTrue(b["ok"])
        self.assertEqual(h.validate("meta.schema.json", b["meta"]), [])
        self.assertEqual(b["deal_validation"]["rests_on"], ["resale", "auction"])

    def test_prices_of_a_non_car(self):
        self.world["profile"] = make_profile(make="HINO", model="338")
        b = self.call(f"/m/vin/{VIN}/prices")[0].json()
        self.assertFalse(b["ok"])
        self.assertEqual(self.pricer.calls, [])


class DatabaseDownTests(unittest.TestCase):
    """The real resolver, a real connection attempt to a closed port: 503 db_unavailable, never a 500 trace."""

    def setUp(self):
        config.set_for_tests(config.Settings(pool_wait_s=0.5))
        self.undo = h.ready_store()
        import os
        self.old = os.environ.get("DATABASE_URL_MODELS")
        os.environ["DATABASE_URL_MODELS"] = "postgresql://nobody@127.0.0.1:9/none"
        db.set_pool(db.ReadPool(require_port=9, size=2, wait_s=0.5))
        self.client, self.call = h.vin_app()

    def tearDown(self):
        import os
        db.set_pool(None)
        config.set_for_tests(None)
        if self.old is None:
            os.environ.pop("DATABASE_URL_MODELS", None)
        else:
            os.environ["DATABASE_URL_MODELS"] = self.old
        self.undo()

    def test_each_route_says_db_unavailable(self):
        for path in (f"/m/vin/{VIN}", f"/m/vin/{VIN}/profile", f"/m/vin/{VIN}/prices"):
            r, rid = self.call(path)
            self.assertEqual(r.status_code, 503, r.text)
            b = r.json()
            self.assertEqual((b["code"], b["rid"]), ("db_unavailable", rid))
            self.assertEqual(h.validate("error.schema.json", b), [])
            self.assertNotIn("nobody", r.text)
            self.assertNotIn("127.0.0.1", r.text)
            self.assertNotIn("Traceback", r.text)

    def test_the_compat_shim_turns_it_into_a_reason_not_a_crash(self):
        from platform_models import compat
        ans, err = compat._ask_in_process(VIN, None)
        self.assertIsNone(ans)
        self.assertTrue(err.startswith("OperationalError"), err)
        self.assertNotIn("nobody", err)


if __name__ == "__main__":
    unittest.main()
