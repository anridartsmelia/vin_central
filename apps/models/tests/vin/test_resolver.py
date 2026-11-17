"""The profile resolver (ported from vinoracle/resolve.py) on hand-built rows of the view. No database; the demand-lab library is imported for the names."""
from __future__ import annotations

import random
import unittest

from platform_models.server.vin import config, resolver
from . import helpers as h


class PickTests(unittest.TestCase):
    """The Oracle's pick, dispute and claim order, reproduced from the view's claims."""

    def test_the_oracle_order_matches_the_oracle_algorithm_on_random_claims(self):
        order = h.oracle_trust_order()
        rng = random.Random(20261020)
        names = list(h.ORACLE_TRUST) + ["body_style_x", "color"]
        sources = ["nhtsa", "copart", "iaai", "apiauctions", "autohelperbot", "carfax", "autoastat"]
        values = ["A", "a ", "B", "", None, "12,000", "x"]
        for case in range(400):
            attrs, claims_by_name = [], {}
            n_id = 0
            for name in rng.sample(names, rng.randint(1, 8)):
                for _ in range(rng.randint(1, 6)):
                    n_id += 1
                    attrs.append((name, rng.choice(sources), rng.choice(values), n_id))
            # the Oracle reads ORDER BY name, source; ties keep the id order the database returns them in
            attrs.sort(key=lambda a: (a[0], a[1], a[3]))
            row = {"year": rng.choice([None, 2014, 2015]), "make": rng.choice([None, "TOYOTA"]), "model": rng.choice([None, "CAMRY"]),
                   "mileage": rng.choice([None, "100,000"]), "primary_damage": rng.choice([None, "FRONT END"]), "market_value": rng.choice([None, "$5,000"])}
            want = h.oracle_profile_dict("V", [(a[0], a[1], a[2]) for a in attrs], row)
            # the view: claims per name ordered by (a rank that is NOT the Oracle's, source, id) - here a pseudo rank by the length of the source name
            view_claims: dict = {}
            for a in sorted(attrs, key=lambda a: (len(a[1]) % 3, a[1], a[3])):
                view_claims.setdefault(a[0], []).append((a[1], a[2], "2026-09-0%dT01:02:03" % (1 + a[3] % 8)))
            prof = resolver.profile_from_row("v" + "0" * 5, h.view_row("V" * 6, view_claims, **row), order)
            self.assertEqual(sorted(prof.fields), sorted(want), case)
            for name, (value, source, disputed, claims) in want.items():
                f = prof.fields[name]
                self.assertEqual((f.value, f.source, f.disputed), (value, source, disputed), (case, name))
                self.assertEqual([(c.source, c.value) for c in f.claims], claims, (case, name))

    def test_the_vehicles_row_is_a_claim_of_its_own_and_ranks_last(self):
        order = h.oracle_trust_order()
        row = h.view_row("4T1BF1FK2EU336816", {"mileage": [("copart", "100,000", "2026-09-07T02:10:00"), ("apiauctions", "90,000", "2026-09-08T02:10:00")]},
                         year=2014, make="TOYT", model="CAMRY", mileage="90,000", primary_damage="FRONT END")
        p = resolver.profile_from_row("4T1BF1FK2EU336816", row, order)
        self.assertEqual((p.fields["mileage"].value, p.fields["mileage"].source), ("100,000", "copart"))      # the auction house, not the aggregator
        self.assertTrue(p.fields["mileage"].disputed)
        self.assertEqual([c.source for c in p.fields["mileage"].claims], ["apiauctions", "copart", "vin-central"])
        self.assertEqual(p.fields["year"].source, "vin-central")                                              # only the summary row knows it
        self.assertEqual(p.sources_seen, ["apiauctions", "copart"])                                           # 'vin-central' is not a source seen
        self.assertEqual(p.fields["year"].claims[0].observed_at, None)

    def test_the_view_order_is_used_when_asked(self):
        row = h.view_row("4T1BF1FK2EU336816", {"mileage": [("apiauctions", "90,000", "2026-09-08T02:10:00"), ("copart", "100,000", "2026-09-07T02:10:00")]})
        self.assertEqual(resolver.profile_from_row("4T1BF1FK2EU336816", row, None).fields["mileage"].source, "apiauctions")     # the view's own pick
        self.assertEqual(resolver.profile_from_row("4T1BF1FK2EU336816", row, h.oracle_trust_order()).fields["mileage"].source, "copart")

    def test_observed_at_is_utc_iso(self):
        row = h.view_row("4T1BF1FK2EU336816", {"current_bid": [("copart", "$1,200", "2026-09-07T02:10:00.5")], "title": [("copart", "X", None)]})
        f = resolver.profile_from_row("4T1BF1FK2EU336816", row, h.oracle_trust_order()).fields
        self.assertEqual(f["current_bid"].claims[0].observed_at, "2026-09-07T02:10:00.500000Z")
        self.assertIsNone(f["title"].claims[0].observed_at)
        self.assertEqual(resolver.iso_z(resolver.parse_ts("2026-09-07T04:10:00+02:00")), "2026-09-07T02:10:00Z")
        self.assertIsNone(resolver.parse_ts("not a time"))
        self.assertIsNone(resolver.parse_ts(None))


class ShapeTests(unittest.TestCase):
    def setUp(self):
        self.order = h.oracle_trust_order()

    def test_to_dict_has_the_oracles_keys(self):
        row = h.view_row("4T1BF1FK2EU336816", {"make": [("nhtsa", "TOYOTA", "2026-09-07T02:10:00")], "model": [("nhtsa", "Camry", "2026-09-07T02:10:00")],
                                               "year": [("nhtsa", "2014", "2026-09-07T02:10:00")], "mileage": [("copart", "121,375 mi", "2026-09-07T02:10:00")],
                                               "primary_damage": [("copart", "FRONT END", "2026-09-07T02:10:00")]}, year=2014, make="TOYOTA", model="Camry")
        d = resolver.profile_from_row("4T1BF1FK2EU336816", row, self.order).to_dict()
        self.assertEqual(sorted(d), sorted(["vin", "found", "make", "model", "year", "mileage_km", "damage", "is_car", "not_a_car_reason", "sources_seen", "fields"]))
        self.assertEqual((d["make"], d["year"], d["mileage_km"], d["damage"], d["is_car"]), ("TOYOTA", 2014, round(121375 * 1.609344), "FRONT END", True))
        self.assertEqual(sorted(d["fields"]["make"]), ["claims", "disputed", "name", "source", "value"])
        self.assertEqual(sorted(d["fields"]["make"]["claims"][0]), ["observed_at", "source", "value"])

    def test_the_library_decides_what_is_a_car(self):
        for make, car in (("TOYT", True), ("HOND", True), ("FRHT", False), ("THMS", False), ("HARL", False), ("CANA", False)):
            row = h.view_row("1" * 6, {"make": [("copart", make, "2026-09-07T02:10:00")], "model": [("copart", "X", "2026-09-07T02:10:00")]})
            p = resolver.profile_from_row("1" * 6, row, self.order)
            self.assertEqual(p.is_car, car, (make, p.make, p.not_a_car_reason))
            if not car:
                self.assertIn("not a passenger car", p.not_a_car_reason)
        p = resolver.profile_from_row("1" * 6, h.view_row("1" * 6, {}), self.order)
        self.assertFalse(p.is_car)
        self.assertEqual(p.not_a_car_reason, "no make recorded")

    def test_year_and_odometer_rules_are_the_oracles(self):
        row = h.view_row("1" * 6, {"year": [("nhtsa", "2015.0", None)], "make": [("nhtsa", "TOYOTA", None)], "mileage": [("iaai", "1 mi", None)]})
        p = resolver.profile_from_row("1" * 6, row, self.order)
        self.assertEqual(p.year, 2015)
        self.assertIsNone(p.mileage_km)                  # IAAI writes '1 mi' when it has none: not a reading
        row = h.view_row("1" * 6, {"mileage": [("autohelperbot", "4,466 mi 7,187 km", None)]})
        self.assertEqual(resolver.profile_from_row("1" * 6, row, self.order).mileage_km, round(4466 * 1.609344))


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.description = None
        self._rows = []

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=()):
        self.conn.queries.append((sql, params))
        if "v_vehicle_profile_v1" in sql:
            row = self.conn.rows.get(params[0])
            self.description = [type("D", (), {"name": k})() for k in (row or {})]
            self._rows = [tuple(row.values())] if row else []
        elif "v_source_trust_v1" in sql:
            self._rows = [("field", k, i + 1, s) for k, v in h.ORACLE_TRUST.items() for i, s in enumerate(v)] + \
                         [("default", "*", i + 1, s) for i, s in enumerate(h.ORACLE_DEFAULT)]
        else:
            self._rows = []

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return self._rows


class FakeConn:
    def __init__(self, rows):
        self.rows = rows
        self.queries = []

    def cursor(self):
        return FakeCursor(self)


class QueryTests(unittest.TestCase):
    def setUp(self):
        resolver.reset_trust_cache()
        config.set_for_tests(config.Settings())

    def tearDown(self):
        config.set_for_tests(None)
        resolver.reset_trust_cache()

    def test_one_query_on_the_view_by_primary_key_and_nothing_with_upper(self):
        row = h.view_row("4T1BF1FK2EU336816", {"make": [("nhtsa", "TOYOTA", "2026-09-07T02:10:00")]}, year=2014)
        conn = FakeConn({"4T1BF1FK2EU336816": row})
        p = resolver.fetch_profile(conn, " 4t1bf1fk2eu336816 ")
        self.assertEqual(p.vin, "4T1BF1FK2EU336816")
        sqls = [q[0] for q in conn.queries]
        self.assertTrue(any("FROM public.v_vehicle_profile_v1 WHERE vin = %s" in s for s in sqls), sqls)
        self.assertFalse(any("upper(" in s.lower() for s in sqls), sqls)
        self.assertEqual([q[1] for q in conn.queries if "v_vehicle_profile_v1" in q[0]], [("4T1BF1FK2EU336816",)])       # a parameter, never formatted in
        self.assertTrue(any("v_source_trust_v1" in s for s in sqls))                                                       # the order comes from the one table

    def test_an_unknown_vin_is_none(self):
        self.assertIsNone(resolver.fetch_profile(FakeConn({}), "1" * 17))

    def test_the_trust_rows_make_the_oracle_order(self):
        order = resolver.load_trust(FakeConn({}), "oracle")
        self.assertEqual(order.by_field, {k: tuple(v) for k, v in h.ORACLE_TRUST.items()})
        self.assertEqual(order.default, tuple(h.ORACLE_DEFAULT))

    def test_vin_trust_order_vin_central_takes_the_views_pick(self):
        config.set_for_tests(config.Settings(trust_order="vin-central"))
        self.assertIsNone(resolver.trust(FakeConn({})))


class VinFormat(unittest.TestCase):
    def test_vin_pattern(self):
        for ok in ("4T1BF1FK2EU336816", "ABC123", "a" * 0 + "1HGCM82633A004352"):
            self.assertTrue(resolver.VIN_RE.match(ok.upper()), ok)
        for bad in ("", "12345", "4T1BF1FK2EU3368160", "4T1 BF1FK2EU336816", "4T1BF1FK2EU33681;", "../etc/passwd"):
            self.assertFalse(resolver.VIN_RE.match(bad), bad)


if __name__ == "__main__":
    unittest.main()
