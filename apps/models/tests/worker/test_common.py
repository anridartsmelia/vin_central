"""The worker's configuration rules, resources and the pieces of the runner that need no database."""
from __future__ import annotations

import inspect
import os
import unittest
from pathlib import Path

from platform_models.worker import batch, common, jobs, runner

DSN_STAGE = "postgresql://u:p@127.0.0.1:5434/vin_central_stage"


def env(role="estimate", **over):
    e = {"VIN_STAGE": "1", "VIN_PLATFORM_ROLE": role, common.DSN_ENV[role]: DSN_STAGE}
    e.update(over)
    return {k: v for k, v in e.items() if v is not None}


class Configuration(unittest.TestCase):
    def test_a_good_environment_passes(self):
        for role in common.ROLES:
            common.check_environment(role, env(role))

    def refused(self, role, e, key):
        with self.assertRaises(common.ConfigError) as cm:
            common.check_environment(role, e)
        self.assertIn(key, str(cm.exception))
        self.assertNotIn("postgresql://", str(cm.exception), "a message names keys, never values")
        self.assertNotIn(":p@", str(cm.exception))

    def test_the_role_marker_is_required_and_must_match(self):
        self.refused("estimate", env("estimate", VIN_PLATFORM_ROLE=None), "VIN_PLATFORM_ROLE")
        self.refused("estimate", env("estimate", VIN_PLATFORM_ROLE="batch"), "VIN_PLATFORM_ROLE")
        self.refused("gpu", env("gpu", VIN_PLATFORM_ROLE="api"), "VIN_PLATFORM_ROLE")
        with self.assertRaises(common.ConfigError):
            common.check_environment("api", env("estimate", VIN_PLATFORM_ROLE="api"))

    def test_one_database_role_per_process(self):
        self.refused("estimate", env("estimate", DATABASE_URL_BATCH=DSN_STAGE), "DATABASE_URL_BATCH")
        self.refused("batch", env("batch", DATABASE_URL_MODELS=DSN_STAGE), "DATABASE_URL_MODELS")
        self.refused("estimate", env("estimate", DATABASE_URL_MODELS=None), "DATABASE_URL_MODELS")
        self.refused("batch", env("batch", DATABASE_URL_BATCH=None), "DATABASE_URL_BATCH")

    def test_no_secret_a_worker_does_not_use(self):
        self.refused("estimate", env("estimate", ASSERTION_PRIVATE_KEY="TOPSECRET"), "ASSERTION_PRIVATE_KEY")
        self.refused("batch", env("batch", JWT_SECRET="TOPSECRET"), "JWT_SECRET")

    def test_stage_means_the_stage_cluster(self):
        for dsn in ("postgresql://u:p@127.0.0.1:5432/vin_central", "postgresql://u:p@127.0.0.1/vin_central", "host=127.0.0.1 dbname=x user=u"):
            self.refused("estimate", env("estimate", DATABASE_URL_MODELS=dsn), "stage cluster")
        common.check_environment("estimate", env("estimate", DATABASE_URL_MODELS="host=127.0.0.1 port=5434 dbname=p28_scratch user=u"))     # key=value form, as the launcher writes it

    def test_the_live_oracle_is_refused_on_stage_a_closed_port_is_fine(self):
        self.refused("estimate", env("estimate", VIN_ORACLE_URL="http://127.0.0.1:8110"), "8110")
        common.check_environment("estimate", env("estimate", VIN_ORACLE_URL="http://127.0.0.1:9"))

    def test_host_must_be_loopback(self):
        self.refused("estimate", env("estimate", HOST="0.0.0.0"), "HOST")

    def test_prepare_forces_no_warm_up_and_a_closed_oracle(self):
        e = {"VIN_STAGE": "1", "VINPRICE_WARM": "1"}
        common.prepare_environment("batch", e)
        self.assertEqual((e["VINPRICE_WARM"], e["VIN_ORACLE_URL"]), ("0", "http://127.0.0.1:9"))
        self.assertNotIn("OMP_NUM_THREADS", e)

    def test_the_estimate_worker_runs_one_numeric_thread(self):
        """Measured on the host: two estimate workers on the same cores with the default OpenMP thread count do not finish a lookup in 400 s; with one thread, 5.7 s each."""
        e = {}
        common.prepare_environment("estimate", e)
        for k in common.THREAD_KEYS:
            self.assertEqual(e[k], "1")
        e = {"WORKER_THREADS": "2", "MKL_NUM_THREADS": "4"}
        common.prepare_environment("estimate", e)
        self.assertEqual((e["OMP_NUM_THREADS"], e["MKL_NUM_THREADS"]), ("2", "4"))       # WORKER_THREADS sets the default, an explicit variable wins


class Resources(unittest.TestCase):
    def test_core_lists(self):
        self.assertEqual(common.parse_cores("0-3,8,10-11"), {0, 1, 2, 3, 8, 10, 11})
        self.assertEqual(common.parse_cores("5"), {5})
        for bad in ("", "3-1", "x"):
            with self.assertRaises((common.ConfigError, ValueError)):
                common.parse_cores(bad)

    def test_the_roles_have_the_plans_cores(self):
        self.assertEqual(common.DEFAULT_CORES, {"estimate": "0-7", "tailer": "0-7", "batch": "8-39", "gpu": "8-39"})
        for spec in common.DEFAULT_CORES.values():
            common.parse_cores(spec)


class DataRoot(unittest.TestCase):
    def test_stage_data_root_rules(self):
        from platform_models import startup_assert
        stage = Path(startup_assert.roots()[1])
        old = dict(os.environ)
        try:
            os.environ.update({"VIN_STAGE": "1"})
            os.environ.pop("DATA_ROOT", None)
            self.assertEqual(common.data_root(), stage)
            os.environ["DATA_ROOT"] = str(stage / "scratch-p28" / "refit-root")
            self.assertEqual(common.data_root(), stage / "scratch-p28" / "refit-root")
            os.environ["DATA_ROOT"] = str(stage.parent / "elsewhere")
            with self.assertRaises(common.ConfigError):
                common.data_root()
        finally:
            os.environ.clear()
            os.environ.update(old)


class Jobs(unittest.TestCase):
    def test_job_from_row(self):
        j = jobs.Job.from_row({"id": 48213, "kind": "price.estimate", "queue": "estimate", "payload": {"a": 1}, "attempts": 2, "max_attempts": 3, "lease_token": "tok",
                               "lease_expires_at": None, "dedupe_key": "k", "requested_by": "u", "request_id": "r", "capabilities": ["gpu"], "cancel_requested": False})
        self.assertEqual((j.public_id, j.attempts, j.capabilities), ("j48213", 2, ["gpu"]))

    def test_the_runner_hands_the_real_module_to_main(self):
        """`python -m platform_models.worker.runner` runs the file as __main__; classes defined there are not the classes the handler modules import. The entry
        point must start the work from the module under its real name, or `except JobFailed` never matches what a handler raises (found by the integration run)."""
        src = inspect.getsource(runner)
        tail = src[src.rindex('if __name__ == "__main__":'):]
        self.assertIn("from platform_models.worker.runner import main", tail)
        self.assertIs(batch.JobFailed, runner.JobFailed)

    def test_every_handler_module_takes_its_exceptions_from_the_runner(self):
        from platform_models.worker import child, estimate, gpu
        for m in (batch, child, estimate, gpu):
            self.assertIs(m.JobFailed if hasattr(m, "JobFailed") else runner.JobFailed, runner.JobFailed, m.__name__)

    def test_the_drain_backstop_waits_for_a_cooperative_handler(self):
        """A subprocess handler stops its child at the drain time (SIGTERM, up to the child grace, then SIGKILL) and hands the job back itself. The backstop must not fire first:
        it exits the process at once and the child, which has its own session, would outlive it (found by the integration run)."""
        from platform_models.worker import child
        self.assertGreater(runner.Worker.BACKSTOP_EXTRA_S, child.DEFAULT_GRACE_S + 5)

    def test_spec_kinds(self):
        from platform_models.worker import estimate, gpu
        env = {"PLATFORM_TEST_KINDS": "1", "VIN_STAGE": "1"}
        self.assertEqual(sorted(estimate.make_spec({}).handlers), ["price.estimate"])
        b = batch.make_spec({})
        self.assertEqual(sorted(b.handlers), ["backtest.market", "backtest.segment", "backtest.vinprice", "derive.chain", "registry.promote", "registry.rollback", "vinprice.warm"])
        self.assertEqual((b.queues, b.capabilities), (["batch"], []))
        self.assertIn("test.sleep", batch.make_spec(env).handlers)
        self.assertNotIn("test.sleep", batch.make_spec({"PLATFORM_TEST_KINDS": "1"}).handlers, "test kinds exist on stage only")
        g = gpu.make_spec({})
        self.assertEqual((g.queues, g.capabilities), (["gpu"], ["gpu"]))
        self.assertEqual(sorted(g.handlers), ["gpu.backtest_ai", "gpu.train", "gpu.vinprice_ai"])

    def test_estimate_leases_are_short_and_batch_leases_long(self):
        from platform_models.worker import estimate
        e, b = estimate.make_spec({}), batch.make_spec({})
        self.assertLess(e.lease_s, b.lease_s)
        self.assertGreaterEqual(e.lease_s, 3 * e.heartbeat_s)          # one lost heartbeat must not cost the job
        self.assertGreaterEqual(b.lease_s, 3 * b.heartbeat_s)
        self.assertFalse(e.run_rows)
        self.assertTrue(b.run_rows)


class ServableGuard(unittest.TestCase):
    """Phase 2 review: a pointer move to a set the library would not serve is refused before it happens (batch.assert_servable)."""

    class Conn:
        def cursor(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def run_guard(self, set_row, newest, what="rollback"):
        import sys
        import types
        from unittest import mock
        from platform_models.registry import db as rdb
        snap = types.SimpleNamespace(derived=types.SimpleNamespace(name=newest[0]), central=types.SimpleNamespace(name=newest[1]))
        fake = types.ModuleType("demandlab.vinprice.snap")
        fake.latest = lambda: snap
        with mock.patch.object(rdb, "get_set", lambda cur, sid: set_row), \
                mock.patch.dict(sys.modules, {"demandlab": types.ModuleType("demandlab"), "demandlab.vinprice": types.ModuleType("demandlab.vinprice"), "demandlab.vinprice.snap": fake}):
            batch.assert_servable(self.Conn(), 5, what)

    def row(self, d, c):
        return {"derived": {"label": d}, "central": {"label": c}}

    def test_the_set_the_library_serves_passes(self):
        self.run_guard(self.row("D2", "C2"), ("D2", "C2"))

    def test_a_set_the_library_would_not_serve_is_refused_with_the_reason(self):
        with self.assertRaises(runner.JobFailed) as cm:
            self.run_guard(self.row("D1", "C1"), ("D2", "C2"))
        self.assertEqual(cm.exception.code, "promote_gate_failed")
        self.assertIn("not served by the library", str(cm.exception))
        self.assertIn("D1", str(cm.exception))
        self.assertFalse(cm.exception.retry)

    def test_one_directory_matching_is_not_enough(self):
        with self.assertRaises(runner.JobFailed):
            self.run_guard(self.row("D2", "C1"), ("D2", "C2"), what="promote")

    def test_a_set_the_registry_does_not_know_is_left_to_the_registry(self):
        self.run_guard(None, ("D2", "C2"))


if __name__ == "__main__":
    unittest.main()
