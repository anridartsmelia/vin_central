"""The cache key K, the canonical JSON it is made of and the code stamp (pure: no database, no library)."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from platform_models.server.compute import keys

CAR = {"vin": "", "make": "TOYOTA", "model": "Camry", "year": 2015, "mileage_km": 120000.0, "provenance": {"make": {"value": "TOYOTA", "source": "override"}},
       "resolution": {"vin": None, "found": False, "is_car": True, "overrides": ["make", "model"], "notes": []}}
POLICY = {"capital_rate": 0.18, "margin_pct": 0.1, "risk_factor": 1.0, "repair_contingency": 500.0, "carry_in_bid": False}


def kw(**over):
    base = dict(car=CAR, as_of="2026-10-20", repair=None, policy=POLICY, lang="en", snapshot_set_id=1, fit_version="stage-phase2", code_stamp="abcdef0123456789")
    base.update(over)
    return base


class Normalize(unittest.TestCase):
    def test_json_safe(self):
        import numpy as np
        import pandas as pd
        out = keys.normalize({"a": np.float64(1.5), "b": np.int64(3), "c": float("nan"), "d": (1, 2), "e": {3, 1}, "f": pd.Timestamp("2026-10-20"), "g": np.array([1, 2]),
                              "h": float("inf"), "i": None, "j": True})
        self.assertEqual(out, {"a": 1.5, "b": 3, "c": None, "d": [1, 2], "e": [1, 3], "f": "2026-10-20T00:00:00", "g": [1, 2], "h": None, "i": None, "j": True})
        json.dumps(out, allow_nan=False)
        self.assertIs(type(out["a"]), float)
        self.assertIs(type(out["b"]), int)

    def test_unknown_types_fail_loudly(self):
        class Odd:
            pass
        with self.assertRaises(TypeError):
            keys.normalize({"x": Odd()})

    def test_canonical_is_sorted_compact_and_keeps_unicode(self):
        self.assertEqual(keys.canonical({"b": 1, "a": {"d": 2, "c": "ფსონი"}}), '{"a":{"c":"ფსონი","d":2},"b":1}')

    def test_nan_never_reaches_the_hash(self):
        a = keys.cache_key(**kw(car={**CAR, "est_retail_usd": float("nan")}))
        b = keys.cache_key(**kw(car={**CAR, "est_retail_usd": None}))
        self.assertEqual(a, b)


class CacheKey(unittest.TestCase):
    def test_stable_and_hex(self):
        k = keys.cache_key(**kw())
        self.assertRegex(k, r"^[0-9a-f]{64}$")
        self.assertEqual(k, keys.cache_key(**kw()))

    def test_dict_order_does_not_matter(self):
        rev = dict(reversed(list(CAR.items())))
        self.assertEqual(keys.cache_key(**kw()), keys.cache_key(**kw(car=rev)))

    def test_every_input_changes_the_key(self):
        base = keys.cache_key(**kw())
        changes = {
            "car": {**CAR, "mileage_km": 120001.0}, "as_of": "2026-10-21", "repair": 1500.0, "policy": {**POLICY, "margin_pct": 0.12}, "lang": "ka", "snapshot_set_id": 2,
            "fit_version": "other", "code_stamp": "0000000000000000"}
        for name, value in changes.items():
            self.assertNotEqual(base, keys.cache_key(**kw(**{name: value})), name)

    def test_the_vin_and_provenance_are_part_of_the_car(self):
        """The answer echoes both, so two VINs of the same spec must not share a body (a deviation from the contract's field list, keys.py docstring)."""
        a = keys.cache_key(**kw(car={**CAR, "vin": "4T1BF1FK2EU336816"}))
        b = keys.cache_key(**kw(car={**CAR, "vin": "4T1BF1FK2EU000000"}))
        self.assertNotEqual(a, b)
        c = keys.cache_key(**kw(car={**CAR, "provenance": {"make": {"value": "TOYOTA", "source": "copart"}}}))
        self.assertNotEqual(keys.cache_key(**kw()), c)

    def test_lang_is_in_the_key_until_p31(self):
        self.assertNotEqual(keys.cache_key(**kw(lang="en")), keys.cache_key(**kw(lang="ka")))

    def test_inputs_is_what_the_key_hashes(self):
        inp = keys.inputs(**kw())
        self.assertEqual(keys.key_of(inp), keys.cache_key(**kw()))
        self.assertEqual(inp["format"], keys.FORMAT)
        self.assertEqual(set(inp), {"format", "car", "as_of", "repair", "policy", "lang", "snapshot_set_id", "fit_version", "code_stamp"})

    def test_a_json_round_trip_keeps_the_key(self):
        """The worker re-hashes the inputs it read back from jsonb; the values the library produces must survive that."""
        inp = keys.inputs(**kw(car={**CAR, "est_retail_usd": 8500.0, "odometer_miles": 74565, "displacement": 2.5}))
        again = json.loads(json.dumps(inp))
        self.assertEqual(keys.key_of(inp), keys.key_of(again))


class Bid(unittest.TestCase):
    BID_CAR = {**CAR, "current_bid": 4200.0, "current_bid_kind": "current"}

    def test_the_unmodified_library_has_no_decision_field_so_the_bid_stays(self):
        self.assertEqual(keys.drop_unused_bid(self.BID_CAR), self.BID_CAR)

    def test_a_stale_or_ageless_bid_is_removed_before_hashing_and_pricing(self):
        for use in ("stale", "ageless", "ignored"):
            car = {**self.BID_CAR, "decision_use": use}
            out = keys.drop_unused_bid(car)
            self.assertNotIn("current_bid", out)
            self.assertNotIn("current_bid_kind", out)
            self.assertEqual(keys.cache_key(**kw(car=car)), keys.cache_key(**kw(car={**CAR, "decision_use": use})), "an ignored bid never moves K")

    def test_a_used_bid_stays_and_moves_the_key(self):
        for use in ("used", "final_price"):
            car = {**self.BID_CAR, "decision_use": use}
            self.assertEqual(keys.drop_unused_bid(car), car)
        self.assertNotEqual(keys.cache_key(**kw(car={**self.BID_CAR, "decision_use": "used"})), keys.cache_key(**kw(car={**CAR, "decision_use": "used"})))

    def test_the_input_car_is_not_mutated(self):
        car = {**self.BID_CAR, "decision_use": "stale"}
        keys.drop_unused_bid(car)
        self.assertIn("current_bid", car)


class Helpers(unittest.TestCase):
    def test_ids_and_urls(self):
        self.assertEqual(keys.public_job_id(48213), "j48213")
        self.assertEqual(keys.status_url(7), "/api/jobs/j7")
        self.assertEqual(keys.dedupe_key("ab"), "price.estimate:ab")
        self.assertEqual(keys.warm_dedupe_key(3, "cafe"), "vinprice.warm:3:cafe")
        self.assertLessEqual(len(keys.dedupe_key("0" * 64)), 200)       # ops.job.dedupe_key is at most 200 characters

    def test_result_url_fills_as_of_only_when_absent(self):
        self.assertEqual(keys.result_url("/m/lab/vinprice", "vin=ABC&lang=en", "2026-10-20"), "/api/m/lab/vinprice?vin=ABC&lang=en&as_of=2026-10-20")
        self.assertEqual(keys.result_url("/m/lab/vinprice", "vin=ABC&as_of=2026-10-01", "2026-10-01"), "/api/m/lab/vinprice?vin=ABC&as_of=2026-10-01")
        self.assertEqual(keys.result_url("/m/lab/vinprice", "xas_of=1", "2026-10-20"), "/api/m/lab/vinprice?xas_of=1&as_of=2026-10-20")
        self.assertEqual(keys.result_url("/m/lab/vinprice", "", "2026-10-20"), "/api/m/lab/vinprice?as_of=2026-10-20")

    def test_ddl_free_upsert_uses_seconds(self):
        """make_interval(days => double) does not exist in Postgres (the first run of the integration test found it): seconds take a double."""
        self.assertIn("make_interval(secs => %s)", keys.CACHE_UPSERT)
        self.assertNotIn("days =>", keys.CACHE_UPSERT)


class CodeStamp(unittest.TestCase):
    def make(self, files: dict[str, str]) -> Path:
        d = Path(tempfile.mkdtemp()) / "demandlab"
        for rel, text in files.items():
            p = d / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text)
        return d

    def test_changes_with_any_source_file(self):
        a = keys.code_stamp(self.make({"a.py": "x = 1\n", "sub/b.py": "y = 2\n"}))
        b = keys.code_stamp(self.make({"a.py": "x = 1\n", "sub/b.py": "y = 2\n"}))
        c = keys.code_stamp(self.make({"a.py": "x = 1\n", "sub/b.py": "y = 2\n# comment\n"}))
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)
        self.assertRegex(a, r"^[0-9a-f]{16}$")

    def test_ignores_pycache_and_non_python(self):
        a = keys.code_stamp(self.make({"a.py": "x = 1\n"}))
        b = keys.code_stamp(self.make({"a.py": "x = 1\n", "__pycache__/a.py": "junk", "notes.txt": "hi"}))
        self.assertEqual(a, b)

    def test_a_rename_changes_it(self):
        self.assertNotEqual(keys.code_stamp(self.make({"a.py": "x\n"})), keys.code_stamp(self.make({"b.py": "x\n"})))

    def test_an_empty_directory_is_an_error(self):
        with self.assertRaises(FileNotFoundError):
            keys.code_stamp(self.make({"notes.txt": "x"}))


if __name__ == "__main__":
    unittest.main()
