"""Database tests of the registry, on a SCRATCH database of the stage cluster, as the real role vin_batch.

Environment (set by tools/ci/P1.3.sh; never printed):
    DATABASE_URL_BATCH    DSN of role vin_batch (the value comes from ~/platform/env/stage-batch.env)
    DATABASE_URL_MODELS   DSN of role vin_models (optional: the read-only role checks)
    P13_SCRATCH_DB        name of the scratch database (models schema loaded from the stage catalogue); required

The tests never touch vin_central_stage: every connection names the scratch database explicitly.

    PYTHONPATH=<apps/models> python -m unittest platform_models.registry.tests.test_db -v      (on the host)
"""
from __future__ import annotations

import datetime as dt
import json
import os
import threading
import unittest

import psycopg

from platform_models.registry import adopt, current, db, promote, scan, tree
from platform_models.registry.tests import helpers as H

SCRATCH = os.environ.get("P13_SCRATCH_DB")
NEED = "P13_SCRATCH_DB and DATABASE_URL_BATCH must be set (tools/ci/P1.3.sh does)"


def _clean(conn) -> None:
    """Empty the registry of the scratch database. vin_batch cannot write models.pointer any more, so the
    pointer rows are removed by the schema owner when DATABASE_URL_CORE is set (tools/ci/P1.3.sh sets it from stage-api.env)."""
    if os.environ.get("DATABASE_URL_CORE"):
        owner = db.connect("DATABASE_URL_CORE", dbname=SCRATCH, require_port=5434, autocommit=True)
        try:
            owner.execute("DELETE FROM models.pointer")
        finally:
            owner.close()
    with conn.cursor() as cur:
        for t in ("model_version", "snapshot_set", "snapshot"):
            cur.execute(f"DELETE FROM models.{t}")
        if not os.environ.get("DATABASE_URL_CORE"):
            cur.execute("DELETE FROM models.pointer")
    conn.commit()


@unittest.skipUnless(SCRATCH and os.environ.get("DATABASE_URL_BATCH"), NEED)
class RegistryDb(unittest.TestCase):
    def setUp(self):
        self.assertNotEqual(SCRATCH, "vin_central_stage")
        self.conn = db.connect(dbname=SCRATCH, require_port=5434)          # vin_batch, not autocommit (adopt)
        self.ac = db.connect(dbname=SCRATCH, require_port=5434, autocommit=True)
        _clean(self.conn)
        self.root = H.make_root()
        self.today = dt.date(2026, 10, 20)
        self.params = promote.GateParams(today=self.today)

    def tearDown(self):
        self.conn.close()
        self.ac.close()
        H.cleanup(self.root)

    # ---- helpers
    def adopt(self, **kw):
        return adopt.adopt(str(self.root), dbname=SCRATCH, require_port=5434, **kw)

    def count(self, table):
        with self.conn.cursor() as cur:
            cur.execute(f"SELECT count(*) AS n FROM models.{table}")
            n = cur.fetchone()["n"]
        self.conn.rollback()
        return n

    def pointer(self):
        with self.ac.cursor() as cur:
            return {k: v["snapshot_set_id"] for k, v in db.get_pointer(cur).items()}

    def set_status(self, sid):
        with self.ac.cursor() as cur:
            cur.execute("SELECT status FROM models.snapshot_set WHERE id = %s", (sid,))
            return cur.fetchone()["status"]

    def promote(self, sid=None, runner=None, **kw):
        return promote.promote(str(self.root), sid, params=kw.pop("params", self.params), golden_runner=runner or H.fake_golden(), conn=self.ac,
                               actor="test", **kw)

    def listener(self):
        c = psycopg.connect(db.make_conninfo(os.environ["DATABASE_URL_BATCH"], dbname=SCRATCH), autocommit=True)
        c.execute("LISTEN serving_changed")
        return c

    @staticmethod
    def drain(listener, timeout=1.5):
        return [json.loads(n.payload) for n in listener.notifies(timeout=timeout)]

    def second_generation(self, **kw):
        H.add_generation(self.root, warehouse="2026-10-18T09-07Z", derived="2026-10-18T09-07Z", central="2026-10-20T00-56Z",
                         asof="2026-10-19", frozen="2026-10-20T00:56:20+00:00", fit_ids=("cccccccccccccccc", "dddddddddddddddd"), **kw)

    # ---- adoption
    def test_adopt_registers_everything_and_is_idempotent(self):
        r1 = self.adopt()
        self.assertEqual(self.count("snapshot"), 5)
        self.assertEqual(self.count("model_version"), 12)
        self.assertEqual(self.count("snapshot_set"), 1)
        self.assertEqual(r1["serving_candidate"]["created"], True)
        self.assertEqual(r1["fits"]["inserted"], 12)
        self.assertEqual(r1["fits"]["champions"], 3)
        r2 = self.adopt()
        self.assertEqual({a["action"] for a in r2["snapshot_actions"]}, {"unchanged"})
        self.assertEqual(r2["serving_candidate"]["created"], False)
        self.assertEqual(r2["serving_candidate"]["snapshot_set_id"], r1["serving_candidate"]["snapshot_set_id"])
        self.assertEqual((r2["fits"]["inserted"], r2["fits"]["updated"], r2["fits"]["unchanged"]), (0, 0, 12))
        self.assertEqual((self.count("snapshot"), self.count("model_version"), self.count("snapshot_set")), (5, 12, 1))

    def test_registered_rows_carry_the_facts(self):
        self.adopt()
        with self.ac.cursor() as cur:
            cur.execute("SELECT * FROM models.snapshot_set")
            s = cur.fetchone()
            sid = s["id"]
            self.assertEqual((s["status"], len(s["reference_hash"])), ("candidate", 64))
            full = db.get_set(cur, sid)
            self.assertEqual((full["warehouse"]["label"], full["derived"]["label"], full["central"]["label"]),
                             ("2026-10-11T09-07Z", "2026-10-11T09-07Z", "2026-10-19T00-56Z"))
            self.assertEqual(full["reference"]["sha256"], s["reference_hash"])
            self.assertEqual(full["results"]["label"], "2026-10-19T00-56Z")
            cur.execute("SELECT count(*) AS n FROM models.model_version WHERE snapshot_set_id = %s", (sid,))
            self.assertEqual(cur.fetchone()["n"], 12)
            cur.execute("SELECT approach, target FROM models.model_version WHERE is_champion ORDER BY target")
            self.assertEqual([(r["target"], r["approach"]) for r in cur.fetchall()],
                             [("auction", "gbm_noretail"), ("new", "blend_hedonic_gbm"), ("resale", "blend")])
        # the stored hash equals an independent recomputation of the directory
        row = full["derived"]
        self.assertEqual(row["sha256"], tree.hash_tree(self.root / row["rel_path"], scan.RULES["derived"])[0])

    def test_dry_run_writes_nothing(self):
        r = self.adopt(dry_run=True)
        self.assertEqual({a["action"] for a in r["snapshot_actions"]}, {"inserted"})
        self.assertEqual((self.count("snapshot"), self.count("model_version"), self.count("snapshot_set")), (0, 0, 0))

    def test_drift_is_refused_and_nothing_is_written(self):
        self.adopt()
        d = self.root / "derived" / "2026-10-11T09-07Z" / "panel_unit.parquet"
        d.write_bytes(d.read_bytes() + b"x")
        v = promote.verify(str(self.root), conn=self.ac)
        self.assertFalse(v["ok"])
        self.assertTrue(any("derived/2026-10-11T09-07Z" in m for m in v["mismatches"]))
        with self.assertRaises(db.DriftError) as cm:
            self.adopt()
        self.assertIn("derived/2026-10-11T09-07Z", str(cm.exception))
        self.assertEqual((self.count("snapshot"), self.count("snapshot_set")), (5, 1))

    def test_update_drifted_keeps_the_old_hash_in_the_history(self):
        self.adopt()
        with self.ac.cursor() as cur:
            cur.execute("SELECT sha256 FROM models.snapshot WHERE kind='derived'")
            old = cur.fetchone()["sha256"]
        d = self.root / "derived" / "2026-10-11T09-07Z" / "backtest" / "outcomes_market.json"
        d.write_text(json.dumps({"x": 2}))
        r = self.adopt(update_drifted=True)
        self.assertEqual([a["action"] for a in r["snapshot_actions"] if a["kind"] == "derived"], ["updated"])
        with self.ac.cursor() as cur:
            cur.execute("SELECT sha256, manifest FROM models.snapshot WHERE kind='derived'")
            row = cur.fetchone()
        self.assertNotEqual(row["sha256"], old)
        self.assertEqual(row["manifest"]["history"][0]["sha256"], old)
        self.assertEqual(self.count("snapshot_set"), 1)

    def test_a_changed_fit_is_drift(self):
        self.adopt()
        p = next((self.root / "vincentral").rglob("blend__aaaaaaaaaaaaaaaa.pkl"))
        p.write_bytes(b"different")
        with self.assertRaises(db.DriftError):
            self.adopt()

    def test_champion_flag_follows_the_leaderboard(self):
        self.adopt()
        lb = self.root / "vincentral" / "2026-10-19T00-56Z" / "results" / "leaderboard_resale.json"
        lb.write_text(json.dumps({"leaderboard": [{"approach": "hedonic", "rank": 1}, {"approach": "blend", "rank": 2}]}))
        self.adopt(update_drifted=True)       # results/ is registered as its own row: its hash moved
        with self.ac.cursor() as cur:
            cur.execute("SELECT approach FROM models.model_version WHERE target='resale' AND is_champion")
            self.assertEqual([r["approach"] for r in cur.fetchall()], ["hedonic"])

    def test_adopt_refuses_a_root_without_a_candidate(self):
        H.cleanup(self.root / "reference")
        with self.assertRaises(db.RegistryError):
            self.adopt()
        self.assertEqual(self.count("snapshot"), 0)

    # ---- the pointer
    def test_first_promotion(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        lis = self.listener()
        try:
            self.assertEqual(self.pointer(), {})
            r = self.promote(a)
            self.assertEqual(r["action"], "promoted")
            self.assertEqual(list(r["gates"]), ["integrity", "freshness", "rowcount", "golden", "fits_registered", "unchanged_by_measurement"])
            self.assertEqual(self.pointer(), {"serving": a})
            self.assertEqual(self.set_status(a), "serving")
            notes = self.drain(lis)
            self.assertEqual(notes, [{"name": "serving", "snapshot_set_id": a}])
        finally:
            lis.close()
        cur = current.read(self.root)
        self.assertEqual((cur["snapshot_set_id"], cur["previous_snapshot_set_id"], cur["derived"]["label"], cur["central"]["label"]),
                         (a, None, "2026-10-11T09-07Z", "2026-10-19T00-56Z"))
        self.assertEqual(promote.status(str(self.root), conn=self.ac)["current_json_problems"], [])
        with self.ac.cursor() as cur2:
            cur2.execute("SELECT assertions, promoted_at FROM models.snapshot_set WHERE id = %s", (a,))
            row = cur2.fetchone()
        self.assertIsNotNone(row["promoted_at"])
        self.assertEqual(row["assertions"]["promote"]["gates"]["rowcount"]["compared_with"], None)
        self.assertTrue(row["assertions"]["promote"]["gates"]["integrity"]["ok"])
        self.assertEqual(row["assertions"]["promote"]["actor"], "test")

    def test_promoting_the_serving_set_again_changes_nothing(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        lis = self.listener()
        try:
            r = self.promote(a)
            self.assertEqual(r["action"], "unchanged")
            self.assertEqual(self.drain(lis, 1.0), [])         # no pointer row changed: no NOTIFY
        finally:
            lis.close()
        self.assertEqual(self.pointer(), {"serving": a})

    def test_second_promotion_sets_previous_and_rollback_flips_back_and_forth(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        self.second_generation()
        b = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.assertNotEqual(a, b)
        self.assertEqual(self.set_status(b), "candidate")
        lis = self.listener()
        try:
            r = self.promote(b, params=promote.GateParams(today=dt.date(2026, 10, 21)))
            self.assertEqual(r["gates"]["rowcount"]["compared_with"], a)
            self.assertEqual(self.pointer(), {"serving": b, "previous": a})
            self.assertEqual((self.set_status(a), self.set_status(b)), ("retired", "serving"))
            self.assertEqual(sorted(n["name"] for n in self.drain(lis)), ["previous", "serving"])
            self.assertEqual(current.read(self.root)["snapshot_set_id"], b)
            self.assertEqual(current.read(self.root)["previous_snapshot_set_id"], a)
            # flip back. When the previous set is not the newest by name the estimate workers could not serve it, so the
            # rollback is refused unless the operator says so; nothing moves on the refusal.
            if promote.not_newest_by_name(self.root, db.get_set(self.ac.cursor(), a)):
                with self.assertRaises(db.RegistryError):
                    promote.rollback(str(self.root), conn=self.ac, actor="test")
                self.assertEqual(self.pointer(), {"serving": b, "previous": a})
            rb = promote.rollback(str(self.root), conn=self.ac, actor="test", allow_not_newest=True)
            self.assertEqual((rb["serving"], rb["previous"]), (a, b))
            self.assertEqual(self.pointer(), {"serving": a, "previous": b})
            self.assertEqual((self.set_status(a), self.set_status(b)), ("serving", "retired"))
            self.assertEqual(sorted(n["snapshot_set_id"] for n in self.drain(lis)), sorted([a, b]))
            self.assertEqual(current.read(self.root)["snapshot_set_id"], a)
            self.assertEqual(promote.status(str(self.root), conn=self.ac)["current_json_problems"], [])
            # and forward again
            promote.rollback(str(self.root), conn=self.ac, actor="test", allow_not_newest=True)
            self.assertEqual(self.pointer(), {"serving": b, "previous": a})
            self.assertEqual(current.read(self.root)["snapshot_set_id"], b)
        finally:
            lis.close()

    def test_rollback_without_a_previous_set_is_refused(self):
        with self.assertRaises(db.RegistryError):
            promote.rollback(str(self.root), conn=self.ac)
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        with self.assertRaises(db.RegistryError) as cm:
            promote.rollback(str(self.root), conn=self.ac)
        self.assertIn("previous", str(cm.exception))
        self.assertEqual(self.pointer(), {"serving": a})

    def test_rollback_refuses_when_the_previous_set_was_damaged(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        self.second_generation()
        b = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(b, params=promote.GateParams(today=dt.date(2026, 10, 21)))
        f = self.root / "derived" / "2026-10-11T09-07Z" / "spells.parquet"
        f.write_bytes(f.read_bytes() + b"x")
        with self.assertRaises(promote.GateFailed):
            promote.rollback(str(self.root), conn=self.ac)
        self.assertEqual(self.pointer(), {"serving": b, "previous": a})

    # ---- the gates refuse, and refusing leaves everything as it was
    def test_golden_failure_leaves_the_pointer_alone(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a, runner=H.fake_golden(ok=False))
        self.assertEqual(cm.exception.gate, "golden")
        self.assertIn("champion.resale", str(cm.exception))
        self.assertEqual(self.pointer(), {})
        self.assertEqual(self.set_status(a), "candidate")
        self.assertIsNone(current.read(self.root))

    def test_a_golden_runner_is_mandatory(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        with self.assertRaises(db.RegistryError):
            promote.promote(str(self.root), a, params=self.params, golden_runner=None, conn=self.ac)
        self.assertEqual(self.pointer(), {})

    def test_integrity_failure(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        (self.root / "reference" / "Generation_Map.json").write_text("{}")
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a)
        self.assertEqual(cm.exception.gate, "integrity")
        self.assertEqual(self.pointer(), {})

    def test_a_changed_fit_fails_integrity(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        next((self.root / "vincentral").rglob("blend__bbbbbbbbbbbbbbbb.pkl")).write_bytes(b"swapped")
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a)
        self.assertEqual(cm.exception.gate, "integrity")
        self.assertIn("blend__bbbbbbbbbbbbbbbb.pkl", str(cm.exception))

    def test_stale_data_fails_freshness(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a, params=promote.GateParams(today=dt.date(2026, 12, 31)))
        self.assertEqual(cm.exception.gate, "freshness")
        self.assertEqual(self.pointer(), {})

    def test_downgrade_is_refused_unless_asked_for(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.second_generation()
        b = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(b, params=promote.GateParams(today=dt.date(2026, 10, 21)))
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a, params=promote.GateParams(today=dt.date(2026, 10, 21)))
        self.assertEqual(cm.exception.gate, "freshness")
        self.assertIn("downgrade", str(cm.exception))
        r = self.promote(a, params=promote.GateParams(today=dt.date(2026, 10, 21), allow_older=True), note="a downgrade on purpose, for this test")
        self.assertEqual(r["action"], "promoted")
        self.assertEqual(self.pointer(), {"serving": a, "previous": b})

    def test_a_table_that_lost_rows_fails_rowcount(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        self.second_generation(scale=0.5)
        b = self.adopt()["serving_candidate"]["snapshot_set_id"]
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(b, params=promote.GateParams(today=dt.date(2026, 10, 21)))
        self.assertEqual(cm.exception.gate, "rowcount")
        self.assertIn("shrank", str(cm.exception))
        self.assertEqual(self.pointer(), {"serving": a})
        r = self.promote(b, params=promote.GateParams(today=dt.date(2026, 10, 21), max_shrink=0.6), note="a wider shrink limit, for this test")
        self.assertEqual(r["action"], "promoted")

    def test_a_disappeared_table_fails_rowcount(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        self.second_generation()
        (self.root / "vincentral" / "2026-10-20T00-56Z" / "copart_lots.parquet").unlink()
        b = self.adopt()["serving_candidate"]["snapshot_set_id"]
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(b, params=promote.GateParams(today=dt.date(2026, 10, 21)))
        self.assertIn("disappeared", str(cm.exception))

    def test_a_library_that_serves_another_set_refuses(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        runner = H.fake_golden(ok=False, refused_set=True, library={"derived": "OTHER", "central": "OTHER"})
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a, runner=runner)
        self.assertIn("serves derived OTHER", str(cm.exception))

    def test_a_fit_loaded_from_outside_the_registry_fails(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        runner = H.fake_golden(fits={"loaded": ["vincentral/x/results/models/resale/blend__zzzzzzzzzzzzzzzz.pkl"], "written": []})
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a, runner=runner)
        self.assertEqual(cm.exception.gate, "fits_registered")

    def test_a_measurement_that_writes_into_the_set_fails(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        victim = self.root / "derived" / "2026-10-11T09-07Z" / "backtest" / "outcomes_market.json"

        def runner(s):
            victim.write_text(json.dumps({"x": "written by the library while serving"}))
            return {"ok": True, "n_checks": 1, "hard_failed": [], "checks": [], "fits": {"loaded": [], "written": []}}
        with self.assertRaises(promote.GateFailed) as cm:
            self.promote(a, runner=runner)
        self.assertEqual(cm.exception.gate, "unchanged_by_measurement")
        self.assertEqual(self.pointer(), {})

    def test_loaded_fits_become_verified_and_champions_are_reported(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        champ = "vincentral/2026-10-19T00-56Z/results/models/resale/blend__bbbbbbbbbbbbbbbb.pkl"
        r = self.promote(a, runner=H.fake_golden(fits={"loaded": [champ], "written": []}))
        self.assertEqual(r["gates"]["fits_registered"]["champion_fits_loaded"], ["resale/blend"])
        with self.ac.cursor() as cur:
            cur.execute("SELECT status FROM models.model_version WHERE rel_path = %s", (champ,))
            self.assertEqual(cur.fetchone()["status"], "verified")
            cur.execute("SELECT count(*) AS n FROM models.model_version WHERE status = 'verified'")
            self.assertEqual(cur.fetchone()["n"], 1)

    def test_a_promotion_is_atomic_when_the_mirror_cannot_be_staged(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.root.chmod(0o500)          # CURRENT.json cannot be written
        try:
            with self.assertRaises(OSError):
                self.promote(a)
        finally:
            self.root.chmod(0o700)
        self.assertEqual(self.pointer(), {})
        self.assertEqual(self.set_status(a), "candidate")

    def test_concurrent_promotions_are_serialised(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.second_generation()
        b = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        self.third_generation = H.add_generation(self.root, warehouse="2026-10-19T09-07Z", derived="2026-10-19T09-07Z", central="2026-10-20T10-00Z",
                                                 asof="2026-10-20", frozen="2026-10-20T10:00:00+00:00", fit_ids=("eeeeeeeeeeeeeeee", "ffffffffffffffff"))
        c = self.adopt()["serving_candidate"]["snapshot_set_id"]
        results: dict[int, object] = {}
        gate = threading.Barrier(2)

        def run(sid):
            conn = db.connect(dbname=SCRATCH, require_port=5434, autocommit=True)
            try:
                def runner(s, _sid=sid):
                    gate.wait(timeout=20)           # both pass the gates against the same serving set, then race for the pointer
                    return H.fake_golden()(s)
                results[sid] = promote.promote(str(self.root), sid, params=promote.GateParams(today=dt.date(2026, 10, 21)), golden_runner=runner,
                                               conn=conn, actor=f"t{sid}")
            except Exception as e:  # noqa: BLE001
                results[sid] = e
            finally:
                conn.close()
        ts = [threading.Thread(target=run, args=(s,)) for s in (b, c)]
        [t.start() for t in ts]
        [t.join(60) for t in ts]
        won = [s for s, r in results.items() if isinstance(r, dict)]
        lost = [s for s, r in results.items() if isinstance(r, Exception)]
        self.assertEqual((len(won), len(lost)), (1, 1), results)
        self.assertIn("pointer moved", str(results[lost[0]]))
        self.assertEqual(self.pointer(), {"serving": won[0], "previous": a})
        self.assertEqual(self.set_status(won[0]), "serving")
        self.assertEqual(self.set_status(lost[0]), "candidate")
        self.assertEqual(current.read(self.root)["snapshot_set_id"], won[0])

    def test_write_current_repairs_the_mirror(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        (self.root / "CURRENT.json").unlink()
        self.assertTrue(promote.status(str(self.root), conn=self.ac)["current_json_problems"])
        promote.write_current(str(self.root), conn=self.ac)
        self.assertEqual(promote.status(str(self.root), conn=self.ac)["current_json_problems"], [])

    def test_verify_passes_on_an_untouched_root(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        v = promote.verify(str(self.root), conn=self.ac)
        self.assertTrue(v["ok"], v)
        self.assertEqual((v["directories_checked"], v["fits_checked"]), (5, 12))

    def test_read_serving_for_a_reader(self):
        self.assertIsNone(db.read_serving(self.ac))
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a)
        s = db.read_serving(self.ac)
        self.assertEqual((s["snapshot_set_id"], s["derived"]["label"], s["central"]["label"], s["results"]["label"]), (a, "2026-10-11T09-07Z", "2026-10-19T00-56Z", "2026-10-19T00-56Z"))
        self.assertEqual(s["reference"]["rel_path"], "reference")

    def test_the_promotion_note_and_actor_are_recorded(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        self.promote(a, note="first stage promotion")
        with self.ac.cursor() as cur:
            cur.execute("SELECT note, updated_by FROM models.pointer WHERE name = 'serving'")
            r = cur.fetchone()
        self.assertEqual((r["note"], r["updated_by"]), ("first stage promotion", "test"))


    # ---- who may move the pointer (review fix: models/0005_pointer_gate.sql)
    GATES = ("integrity", "freshness", "rowcount", "golden", "fits_registered", "unchanged_by_measurement")

    def promote_set(self, sid, report, serving=None, note=None):
        with self.ac.cursor() as cur:
            cur.execute("SELECT models.promote_set(%s, %s, %s, %s, 'forger') AS action", (sid, serving, db.Jsonb(report), note))
            return cur.fetchone()["action"]

    def test_vin_batch_cannot_write_the_pointer_or_a_status_directly(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        for sql in ("INSERT INTO models.pointer (name, snapshot_set_id) VALUES ('serving', %d)",
                    "UPDATE models.pointer SET snapshot_set_id = %d", "DELETE FROM models.pointer WHERE snapshot_set_id = %d",
                    "UPDATE models.snapshot_set SET status = 'serving' WHERE id = %d",
                    "UPDATE models.snapshot_set SET promoted_at = now() WHERE id = %d",
                    "UPDATE models.snapshot_set SET assertions = '{\"forged\": true}'::jsonb WHERE id = %d",
                    "INSERT INTO models.snapshot_set (derived_id, reference_hash, status) SELECT derived_id, repeat('b', 16), 'serving' FROM models.snapshot_set WHERE id = %d"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=sql):
                self.ac.execute(sql % a)
        self.assertEqual(self.pointer(), {})
        self.assertEqual(self.set_status(a), "candidate")
        self.ac.execute("UPDATE models.snapshot_set SET note = 'a note is not gated' WHERE id = %d" % a)

    def test_promote_set_refuses_a_forged_or_incomplete_report(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        good = {g: {"ok": True} for g in self.GATES}
        with self.assertRaises(psycopg.errors.RaiseException) as cm:
            self.promote_set(a, {"set_id": a, "gates": {}})
        self.assertIn("integrity", str(cm.exception))
        failed = {**good, "golden": {"ok": False}}
        with self.assertRaises(psycopg.errors.RaiseException) as cm:
            self.promote_set(a, {"set_id": a, "gates": failed})
        self.assertIn("golden", str(cm.exception))
        with self.assertRaises(psycopg.errors.InvalidParameterValue):
            self.promote_set(a, {"set_id": a + 1000, "gates": good})        # the report is about another set
        with self.assertRaises(psycopg.errors.InvalidParameterValue):
            self.promote_set(a, {"gates": good})
        with self.assertRaises(psycopg.errors.SerializationFailure) as cm:
            self.promote_set(a, {"set_id": a, "gates": good}, serving=999999)    # the caller believed another set was serving
        self.assertIn("pointer moved", str(cm.exception))
        with self.assertRaises(psycopg.errors.NoDataFound):
            self.promote_set(a + 1000, {"set_id": a + 1000, "gates": good})
        self.assertEqual(self.pointer(), {})
        self.assertEqual(self.set_status(a), "candidate")

    def test_overridden_gate_inputs_need_a_note(self):
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        report = {"set_id": a, "gates": {g: {"ok": True} for g in self.GATES}, "overrides": ["allow_older"]}
        with self.assertRaises(psycopg.errors.RaiseException) as cm:
            self.promote_set(a, report, note="because")
        self.assertIn("note of at least 20", str(cm.exception))
        self.assertEqual(self.pointer(), {})
        # through promote(): the CLI-level override is detected and recorded, and the same rule applies
        with self.assertRaises(db.RegistryError) as cm2:
            self.promote(a, params=promote.GateParams(today=self.today, max_derived_age_days=3650))
        self.assertIn("note of at least 20", str(cm2.exception))
        self.assertEqual(self.pointer(), {})
        r = self.promote(a, params=promote.GateParams(today=self.today, max_derived_age_days=3650), note="CI run on data older than the limit")
        self.assertEqual(r["overrides"], ["max_derived_age_days"])
        self.assertEqual(self.pointer(), {"serving": a})
        with self.ac.cursor() as cur:
            cur.execute("SELECT assertions FROM models.snapshot_set WHERE id = %s", (a,))
            self.assertEqual(cur.fetchone()["assertions"]["promote"]["overrides"], ["max_derived_age_days"])

    def test_a_rejected_set_cannot_be_promoted_even_with_a_perfect_report(self):
        if not os.environ.get("DATABASE_URL_CORE"):
            self.skipTest("DATABASE_URL_CORE not set")
        a = self.adopt()["serving_candidate"]["snapshot_set_id"]
        owner = db.connect("DATABASE_URL_CORE", dbname=SCRATCH, require_port=5434, autocommit=True)
        try:
            owner.execute("UPDATE models.snapshot_set SET status = 'rejected' WHERE id = %d" % a)
        finally:
            owner.close()
        with self.assertRaises(psycopg.errors.RaiseException):
            self.promote_set(a, {"set_id": a, "gates": {g: {"ok": True} for g in self.GATES}})
        self.assertEqual(self.pointer(), {})


@unittest.skipUnless(SCRATCH and os.environ.get("DATABASE_URL_BATCH") and os.environ.get("DATABASE_URL_MODELS"), "needs DATABASE_URL_MODELS too")
class ModelsRole(unittest.TestCase):
    """The Python API runs as vin_models: it can read the registry and the pointer, and it can write none of it."""

    def test_vin_models_reads_and_cannot_write(self):
        batch = db.connect(dbname=SCRATCH, require_port=5434)
        _clean(batch)
        root = H.make_root()
        try:
            a = adopt.adopt(str(root), dbname=SCRATCH, require_port=5434, conn=batch)["serving_candidate"]["snapshot_set_id"]
            ac = db.connect(dbname=SCRATCH, require_port=5434, autocommit=True)
            promote.promote(str(root), a, params=promote.GateParams(today=dt.date(2026, 10, 20)), golden_runner=H.fake_golden(), conn=ac, actor="t")
            ac.close()
            m = db.connect("DATABASE_URL_MODELS", dbname=SCRATCH, require_port=5434, autocommit=True)
            self.assertEqual(db.read_serving(m)["snapshot_set_id"], a)
            for sql in ("UPDATE models.pointer SET snapshot_set_id = snapshot_set_id",
                        "DELETE FROM models.snapshot_set",
                        "INSERT INTO models.snapshot (kind, label, rel_path, sha256) VALUES ('x','x','x','%s')" % ("0" * 64),
                        "INSERT INTO models.model_version (target, approach, fit_key, rel_path, sha256) VALUES ('t','a','k','p','%s')" % ("0" * 64)):
                with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=sql):
                    m.execute(sql)
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                promote.promote(str(root), a, params=promote.GateParams(today=dt.date(2026, 10, 20)), golden_runner=H.fake_golden(), conn=m)
            m.close()
        finally:
            _clean(batch)
            batch.close()
            H.cleanup(root)


if __name__ == "__main__":
    unittest.main()
