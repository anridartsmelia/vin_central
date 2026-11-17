"""Pure tests of the registry: tree hash, scan, CURRENT.json, the golden judgement. No database, no library, no network.

    PYTHONPATH=<apps/models> python -m unittest platform_models.registry.tests.test_pure -v      (on the host)
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import stat
import unittest
from pathlib import Path

from platform_models.registry import current, golden, scan, tree
from platform_models.registry.tests import helpers as H


def manual_tree_hash(root: Path, skip=lambda rel: False) -> str:
    """An independent computation: sha256sum-format lines of every regular file, sorted by path bytes."""
    lines = []
    for p in sorted(root.rglob("*"), key=lambda q: str(q.relative_to(root)).encode()):
        if p.is_file():
            rel = p.relative_to(root).as_posix()
            if skip(rel):
                continue
            lines.append(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {rel}\n")
    lines.sort(key=lambda s: s.split("  ", 1)[1].encode())
    return hashlib.sha256("".join(lines).encode()).hexdigest()


class TreeTests(unittest.TestCase):
    def setUp(self):
        self.d = H.scratch_dir("tree-")
        (self.d / "a").mkdir()
        (self.d / "a" / "z.txt").write_text("zed")
        (self.d / "a" / "B.txt").write_text("bee")
        (self.d / "m.bin").write_bytes(b"\x00\x01" * 100)
        (self.d / "sub" / "deep").mkdir(parents=True)
        (self.d / "sub" / "deep" / "f").write_text("f")

    def tearDown(self):
        H.cleanup(self.d)

    def test_matches_an_independent_computation(self):
        sha, entries = tree.hash_tree(self.d)
        self.assertEqual(sha, manual_tree_hash(self.d))
        self.assertEqual([e.rel for e in entries], ["a/B.txt", "a/z.txt", "m.bin", "sub/deep/f"])   # byte order: 'B' < 'z'

    def test_stable_and_content_sensitive(self):
        a = tree.hash_tree(self.d)[0]
        self.assertEqual(a, tree.hash_tree(self.d)[0])
        (self.d / "m.bin").write_bytes(b"\x00\x02" * 100)
        self.assertNotEqual(a, tree.hash_tree(self.d)[0])

    def test_rename_and_add_change_the_hash(self):
        a = tree.hash_tree(self.d)[0]
        (self.d / "a" / "z.txt").rename(self.d / "a" / "y.txt")
        b = tree.hash_tree(self.d)[0]
        self.assertNotEqual(a, b)
        (self.d / "new").write_text("n")
        self.assertNotEqual(b, tree.hash_tree(self.d)[0])

    def test_rule_skips_locks_temp_and_pycache(self):
        a = tree.hash_tree(self.d)[0]
        (self.d / ".x.lock").write_text("")
        (self.d / "a" / ".y.lock").write_text("")
        (self.d / "m.bin.123.tmp").write_text("partial")
        (self.d / "w.partial").write_text("partial")
        (self.d / "__pycache__").mkdir()
        (self.d / "__pycache__" / "c.pyc").write_text("c")
        (self.d / ".hidden").mkdir()
        (self.d / ".hidden" / "g").write_text("g")
        self.assertEqual(a, tree.hash_tree(self.d)[0])

    def test_skip_dirs(self):
        rule = tree.Rule(skip_dirs=("sub",))
        a = tree.hash_tree(self.d, rule)[0]
        (self.d / "sub" / "deep" / "f").write_text("changed")
        self.assertEqual(a, tree.hash_tree(self.d, rule)[0])
        self.assertNotEqual(a, tree.hash_tree(self.d)[0])

    def test_symlink_inside_a_tree_is_refused(self):
        os.symlink(self.d / "m.bin", self.d / "link")
        with self.assertRaises(tree.TreeError):
            tree.hash_tree(self.d)
        os.unlink(self.d / "link")
        os.symlink(self.d / "a", self.d / "dlink")
        with self.assertRaises(tree.TreeError):
            tree.hash_tree(self.d)

    def test_metadata_only_reads_nothing(self):
        p = self.d / "m.bin"
        p.chmod(0)
        try:
            sha, entries = tree.hash_tree(self.d, tree.Rule(metadata_only=True))
        finally:
            p.chmod(stat.S_IRUSR | stat.S_IWUSR)
        self.assertTrue(all(e.sha256 is None for e in entries))
        want = hashlib.sha256("".join(f"size:{e.bytes}  {e.rel}\n" for e in entries).encode()).hexdigest()
        self.assertEqual(sha, want)

    def test_not_a_directory(self):
        with self.assertRaises(tree.TreeError):
            tree.hash_tree(self.d / "m.bin")


class ScanTests(unittest.TestCase):
    def setUp(self):
        self.root = H.make_root()

    def tearDown(self):
        H.cleanup(self.root)

    def test_scan_finds_every_kind(self):
        r = scan.scan_data_root(self.root)
        kinds = sorted(s.kind for s in r.snapshots)
        self.assertEqual(kinds, ["central", "derived", "reference", "results", "warehouse"])
        self.assertEqual(len(r.fits), 12)
        self.assertEqual(r.unregistered, [])
        for s in r.snapshots:
            self.assertRegex(s.sha256, r"^[0-9a-f]{64}$")
            self.assertEqual(s.status, "complete", s.key)

    def test_serving_resolution_follows_the_library_rules(self):
        H.add_generation(self.root, warehouse="2026-10-18T09-07Z", derived="2026-10-18T09-07Z", central="2026-10-20T00-56Z")
        r = scan.scan_data_root(self.root)
        sv = r.serving
        self.assertEqual((sv.derived, sv.central, sv.warehouse), ("2026-10-18T09-07Z", "2026-10-20T00-56Z", "2026-10-18T09-07Z"))
        self.assertEqual(len(sv.reference_hash), 64)
        # a newer derived directory WITHOUT backtest cells is not served (api._latest skips it)
        (self.root / "derived" / "2026-10-25T00-00Z").mkdir()
        H.write_parquet(self.root / "derived" / "2026-10-25T00-00Z" / "spells.parquet", 5)
        self.assertEqual(scan.scan_data_root(self.root).serving.derived, "2026-10-18T09-07Z")
        d = scan.scan_data_root(self.root).snapshot("derived", "2026-10-25T00-00Z")
        self.assertEqual(d.status, "complete")      # spells.parquet is the marker; it just is not ready to serve

    def test_partial_directories(self):
        (self.root / "derived" / "2026-10-26T00-00Z").mkdir()
        (self.root / "derived" / "2026-10-26T00-00Z" / "x.txt").write_text("x")
        (self.root / "derived" / "2026-10-27T00-00Z.partial").mkdir()
        r = scan.scan_data_root(self.root)
        self.assertEqual(r.snapshot("derived", "2026-10-26T00-00Z").status, "partial")
        self.assertIsNone(r.snapshot("derived", "2026-10-27T00-00Z.partial"))

    def test_results_and_fits_are_outside_the_central_hash(self):
        a = scan.scan_data_root(self.root).snapshot("central", "2026-10-19T00-56Z").sha256
        (self.root / "vincentral" / "2026-10-19T00-56Z" / "results" / "cells_resale.parquet").write_bytes(b"changed")
        self.assertEqual(a, scan.scan_data_root(self.root).snapshot("central", "2026-10-19T00-56Z").sha256)
        c = scan.scan_data_root(self.root).snapshot("central", "2026-10-19T00-56Z")
        self.assertEqual(c.manifest["excluded"]["results"]["n_files"] > 0, True)

    def test_results_hash_excludes_models_and_locks(self):
        a = scan.scan_data_root(self.root).snapshot("results", "2026-10-19T00-56Z").sha256
        (self.root / "vincentral" / "2026-10-19T00-56Z" / "results" / "models" / "resale" / "blend__cccccccccccccccc.pkl").write_bytes(b"x")
        (self.root / "vincentral" / "2026-10-19T00-56Z" / "results" / ".c.lock").write_text("")
        self.assertEqual(a, scan.scan_data_root(self.root).snapshot("results", "2026-10-19T00-56Z").sha256)

    def test_fit_parsing_and_champions(self):
        r = scan.scan_data_root(self.root)
        by = {(f.target, f.approach, f.fit_key): f for f in r.fits}
        self.assertEqual(len(by), 12)
        champs = sorted((f.target, f.approach, f.fit_key) for f in r.fits if f.is_champion)
        # newest file of the rank-1 approach: the later key (bbbb...) of blend, blend_hedonic_gbm and the provisional gbm_noretail
        self.assertEqual(champs, [("auction", "gbm_noretail", "bbbbbbbbbbbbbbbb"), ("new", "blend_hedonic_gbm", "bbbbbbbbbbbbbbbb"),
                                  ("resale", "blend", "bbbbbbbbbbbbbbbb")])
        a = by[("auction", "gbm_noretail", "bbbbbbbbbbbbbbbb")]
        self.assertTrue(a.metrics["provisional"] and not a.metrics["validated"])
        self.assertTrue(by[("resale", "blend", "aaaaaaaaaaaaaaaa")].metrics["validated"])
        self.assertFalse(by[("resale", "blend", "aaaaaaaaaaaaaaaa")].is_champion)
        self.assertEqual(by[("resale", "blend", "bbbbbbbbbbbbbbbb")].rel_path, "vincentral/2026-10-19T00-56Z/results/models/resale/blend__bbbbbbbbbbbbbbbb.pkl")
        self.assertEqual(by[("resale", "blend", "bbbbbbbbbbbbbbbb")].sha256,
                         hashlib.sha256((self.root / by[("resale", "blend", "bbbbbbbbbbbbbbbb")].rel_path).read_bytes()).hexdigest())

    def test_lock_and_temp_files_are_not_fits(self):
        d = self.root / "vincentral" / "2026-10-19T00-56Z" / "results" / "models" / "resale"
        (d / "blend__dddddddddddddddd.pkl.4242.tmp").write_bytes(b"x")
        (d / "notes.txt").write_text("x")
        self.assertEqual(len(scan.scan_data_root(self.root).fits), 12)

    def test_unregistered_top_level_is_listed_and_never_read(self):
        dealers = self.root / "dealers"
        (dealers / "x").mkdir(parents=True)
        (dealers / "x" / "raw.csv").write_text("pii")
        dealers.chmod(0)
        try:
            r = scan.scan_data_root(self.root)
        finally:
            dealers.chmod(0o700)
        self.assertIn("dealers/", r.unregistered)

    def test_checkpoints_are_metadata_only(self):
        ck = self.root / "checkpoints" / "unit-min1"
        ck.mkdir(parents=True)
        w = ck / "weights.pt"
        w.write_bytes(b"w" * 1000)
        w.chmod(0)
        try:
            r = scan.scan_data_root(self.root)
        finally:
            w.chmod(0o600)
        s = r.snapshot("checkpoints", "unit-min1")
        self.assertEqual((s.n_files, s.bytes), (1, 1000))
        self.assertIn("metadata only", s.manifest["hash"]["algorithm"])

    def test_manifest_content(self):
        r = scan.scan_data_root(self.root)
        d = r.snapshot("derived", "2026-10-11T09-07Z")
        self.assertEqual(d.data_date, dt.date(2026, 10, 12))
        self.assertEqual(d.manifest["links"], {"warehouse": "2026-10-11T09-07Z"})
        self.assertEqual(d.manifest["tables"]["spells.parquet"], 50)
        self.assertRegex(d.row_signature, r"^[0-9a-f]{64}$")
        c = r.snapshot("central", "2026-10-19T00-56Z")
        self.assertEqual(c.data_date, dt.date(2026, 10, 19))
        self.assertEqual(c.created_at, dt.datetime(2026, 10, 19, 0, 56, 20, tzinfo=dt.timezone.utc))
        w = r.snapshot("warehouse", "2026-10-11T09-07Z")
        self.assertEqual(w.data_date, dt.date(2026, 10, 12))      # the helper's cutoff is its asof
        self.assertEqual(w.rel_path, "snapshots/2026-10-11T09-07Z")

    def test_row_signature_follows_the_row_counts(self):
        a = scan.scan_data_root(self.root).snapshot("derived", "2026-10-11T09-07Z").row_signature
        H.write_parquet(self.root / "derived" / "2026-10-11T09-07Z" / "spells.parquet", 51)
        self.assertNotEqual(a, scan.scan_data_root(self.root).snapshot("derived", "2026-10-11T09-07Z").row_signature)

    def test_missing_pieces_give_no_serving_candidate(self):
        H.cleanup(self.root / "reference")
        self.assertIsNone(scan.scan_data_root(self.root).serving)


class CurrentTests(unittest.TestCase):
    def setUp(self):
        self.d = H.scratch_dir("cur-")
        row = lambda k, l: {"kind": k, "label": l, "rel_path": f"{k}/{l}", "sha256": "a" * 64, "id": 1, "data_date": dt.date(2026, 10, 1)}  # noqa: E731
        self.serving = {"snapshot_set_id": 7, "previous_snapshot_set_id": 3, "promoted_at": dt.datetime(2026, 10, 20, tzinfo=dt.timezone.utc),
                        "updated_at": dt.datetime(2026, 10, 20, 1, tzinfo=dt.timezone.utc), "reference_hash": "b" * 64,
                        "warehouse": row("warehouse", "w"), "derived": row("derived", "d"), "central": row("central", "c"),
                        "results": row("results", "c"), "reference": row("reference", "r")}

    def tearDown(self):
        H.cleanup(self.d)

    def test_atomic_write_and_read(self):
        doc = current.build(self.serving, actor="t")
        tmp = current.stage_write(self.d, doc)
        self.assertFalse((self.d / "CURRENT.json").exists())      # nothing visible before commit
        current.commit(self.d, tmp)
        got = current.read(self.d)
        self.assertEqual((got["snapshot_set_id"], got["previous_snapshot_set_id"], got["derived"]["label"]), (7, 3, "d"))
        self.assertEqual(sorted(p.name for p in self.d.iterdir()), ["CURRENT.json"])
        self.assertEqual(current.problems(self.d, self.serving), [])

    def test_discard_leaves_the_old_file(self):
        current.commit(self.d, current.stage_write(self.d, current.build(self.serving, actor="t")))
        tmp = current.stage_write(self.d, {"snapshot_set_id": 99})
        current.discard(tmp)
        self.assertEqual(current.read(self.d)["snapshot_set_id"], 7)

    def test_problems(self):
        self.assertTrue(current.problems(self.d, self.serving))          # missing
        current.commit(self.d, current.stage_write(self.d, current.build(self.serving, actor="t")))
        other = dict(self.serving, snapshot_set_id=8)
        self.assertTrue(any("snapshot_set_id" in p for p in current.problems(self.d, other)))
        self.assertTrue(current.problems(self.d, None))                  # file present, pointer empty

    def test_current_json_is_not_inside_a_registered_tree(self):
        root = H.make_root()
        try:
            a = {s.key: s.sha256 for s in scan.scan_data_root(root).snapshots}
            current.commit(root, current.stage_write(root, current.build(self.serving, actor="t")))
            b = {s.key: s.sha256 for s in scan.scan_data_root(root).snapshots}
            self.assertEqual(a, b)
            self.assertEqual(scan.scan_data_root(root).unregistered, [])
        finally:
            H.cleanup(root)


# --------------------------------------------------------------------------------------------------------- the golden judgement
def good_actuals() -> dict:
    return {
        "library": {"derived": "D", "central": "C"},
        "engine_golden": {"s3": 6436.63, "s2": 6762.3},
        "lab_price": {"central": 6762},
        "champions": {"resale": "blend", "new": "blend_hedonic_gbm", "auction": "gbm_noretail"},
        "policy_pick": "mixture_equal",
        "estimate": {"http": 200, "ok": True, "as_of": "2026-10-20", "champions": {"resale": "blend", "new": "blend_hedonic_gbm", "auction": "gbm_noretail"}},
        "snapshot_checks": [{"name": "rows", "actual": 63400.0}, {"name": "unique", "actual": 0.0}, {"name": "pct", "actual": 99.9}],
        "snapshot_file_integrity": {"automarket": True},
        "fits": {"loaded": ["x.pkl"], "written": []},
    }


class GoldenEvaluateTests(unittest.TestCase):
    def setUp(self):
        self.gd = H.scratch_dir("gold-")
        (self.gd / "price_assertions.json").write_text(json.dumps({"golden_camry": [{"name": "s2", "expected": 6762.3, "tolerance": 1.0}]}))
        self.write_snapshot_assertions()
        self.spec = json.loads(golden.DEFAULT_SPEC.read_text())
        self.spec["snapshot_assertions"]["count"] = 3

    def write_snapshot_assertions(self, **over):
        checks = [{"name": "rows", "kind": "drift", "compare": "tolerance", "expected": 63000, "tolerance": 3000},
                  {"name": "unique", "kind": "hard", "compare": "exact", "expected": 0},
                  {"name": "pct", "kind": "hard", "compare": "min", "expected": 99.0}]
        for c in checks:
            c.update(over.get(c["name"], {}))
        (self.gd / "snapshot_assertions.json").write_text(json.dumps({"checks": checks}))

    def tearDown(self):
        H.cleanup(self.gd)

    def ev(self, actuals=None, spec=None):
        return golden.evaluate(spec or self.spec, actuals or good_actuals(), self.gd, {"derived": "D", "central": "C"})

    def test_good_measurement_passes(self):
        r = self.ev()
        self.assertTrue(r["ok"], r["hard_failed"])
        self.assertEqual(r["hard_failed"], [])
        self.assertEqual(r["snapshot_assertions"], {"total": 3, "hard_failed": 0, "drift": 0})

    def test_the_committed_spec_names_the_numbers_of_the_plan(self):
        s = json.loads(golden.DEFAULT_SPEC.read_text())
        self.assertEqual(s["engine_golden_camry"]["s3_rounded_dollars"], 6437)
        self.assertEqual(s["lab_price"]["expected"], 6762)
        self.assertEqual(s["champions"], {"resale": "blend", "new": "blend_hedonic_gbm", "auction": "gbm_noretail"})
        self.assertEqual(s["policy_pick"], "mixture_equal")
        self.assertEqual(s["snapshot_assertions"]["count"], 16)

    def test_an_altered_number_in_the_spec_fails_the_gate(self):
        for path, value, name in ((("engine_golden_camry", "s3_rounded_dollars"), 6438, "engine.s3_rounded_dollars"),
                                  (("lab_price", "expected"), 6763, "lab.price_central"),
                                  (("policy_pick",), "mixture_median", "policy.market_pick")):
            spec = json.loads(json.dumps(self.spec))
            d = spec
            for k in path[:-1]:
                d = d[k]
            d[path[-1]] = value
            r = self.ev(spec=spec)
            self.assertFalse(r["ok"], path)
            self.assertIn(name, r["hard_failed"])
        for t in ("resale", "new", "auction"):
            spec = json.loads(json.dumps(self.spec))
            spec["champions"][t] = "something_else"
            self.assertIn(f"champion.{t}", self.ev(spec=spec)["hard_failed"])

    def test_an_altered_measurement_fails_the_gate(self):
        a = good_actuals()
        a["lab_price"]["central"] = 6761
        self.assertIn("lab.price_central", self.ev(a)["hard_failed"])
        a = good_actuals()
        a["engine_golden"]["s3"] = 6439.2
        self.assertIn("engine.s3_rounded_dollars", self.ev(a)["hard_failed"])
        a = good_actuals()
        a["champions"]["resale"] = "gbm"
        self.assertIn("champion.resale", self.ev(a)["hard_failed"])

    def test_the_estimate_route_must_answer_and_name_the_same_champions(self):
        a = good_actuals()
        a["estimate"]["ok"] = False
        self.assertIn("estimate.http_ok", self.ev(a)["hard_failed"])
        a = good_actuals()
        a["estimate"]["champions"]["resale"] = "gbm"
        self.assertIn("estimate.champion.resale", self.ev(a)["hard_failed"])
        a = good_actuals()
        a["estimate"] = None
        self.assertFalse(self.ev(a)["ok"])

    def test_an_altered_library_golden_file_fails_the_gate(self):
        (self.gd / "price_assertions.json").write_text(json.dumps({"golden_camry": [{"name": "s2", "expected": 6000.0, "tolerance": 1.0}]}))
        self.assertIn("engine.s2", self.ev()["hard_failed"])
        self.write_snapshot_assertions(unique={"expected": 5})
        self.assertIn("snapshot.unique", self.ev()["hard_failed"])
        self.write_snapshot_assertions()
        (self.gd / "price_assertions.json").unlink()
        self.assertFalse(self.ev()["ok"])

    def test_snapshot_assertion_count_is_pinned(self):
        (self.gd / "snapshot_assertions.json").write_text(json.dumps({"checks": json.loads((self.gd / "snapshot_assertions.json").read_text())["checks"][:2]}))
        self.assertIn("snapshot.assertion_count", self.ev()["hard_failed"])

    def test_drift_is_reported_but_does_not_block(self):
        a = good_actuals()
        a["snapshot_checks"][0]["actual"] = 99999.0
        r = self.ev(a)
        self.assertTrue(r["ok"])
        self.assertEqual(r["drift"], ["snapshot.rows"])
        self.assertEqual(r["snapshot_assertions"]["drift"], 1)

    def test_snapshot_file_integrity_and_missing_snapshot(self):
        a = good_actuals()
        a["snapshot_file_integrity"] = {"automarket": False}
        self.assertFalse(self.ev(a)["ok"])
        a = good_actuals()
        a["snapshot_checks"] = None
        self.assertIn("snapshot.assertions_ran", self.ev(a)["hard_failed"])

    def test_the_library_must_serve_this_set(self):
        a = good_actuals()
        a["library"]["central"] = "OTHER"
        self.assertIn("library.central", self.ev(a)["hard_failed"])

    def test_a_fit_written_during_the_measurement_fails(self):
        a = good_actuals()
        a["fits"]["written"] = ["vincentral/C/results/models/resale/blend__x.pkl"]
        self.assertIn("fits.none_written", self.ev(a)["hard_failed"])

    def test_nan_and_missing_values_fail_closed(self):
        a = good_actuals()
        a["snapshot_checks"][1]["actual"] = float("nan")
        self.assertIn("snapshot.unique", self.ev(a)["hard_failed"])
        a = good_actuals()
        del a["snapshot_checks"][1]
        self.assertIn("snapshot.unique", self.ev(a)["hard_failed"])

    def test_judge_compare_modes(self):
        self.assertTrue(golden.judge({"compare": "min", "expected": 5}, 5))
        self.assertFalse(golden.judge({"compare": "min", "expected": 5}, 4.99))
        self.assertTrue(golden.judge({"compare": "exact", "expected": 0}, 0.0))
        self.assertFalse(golden.judge({"compare": "exact", "expected": 0}, 1e-9))
        self.assertTrue(golden.judge({"compare": "tolerance", "expected": 10, "tolerance": 2}, 12))
        self.assertFalse(golden.judge({"compare": "tolerance", "expected": 10, "tolerance": 2}, 12.1))
        self.assertFalse(golden.judge({"compare": "exact", "expected": 0}, None))


if __name__ == "__main__":
    unittest.main()
