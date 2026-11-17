"""The small read-only connection pool (db.ReadPool): reuse, the size limit with a bounded wait, the one retry of a dead idle connection, no leak on a failed connect."""
from __future__ import annotations

import os
import threading
import time
import unittest
from unittest import mock

import psycopg
from psycopg.pq import TransactionStatus

from platform_models.server.vin import config, db


class FakeInfo:
    transaction_status = TransactionStatus.IDLE


class FakeConn:
    n = 0

    def __init__(self):
        FakeConn.n += 1
        self.id = FakeConn.n
        self.closed = False
        self.info = FakeInfo()
        self.dead = False

    def execute(self, sql):
        if self.dead:
            raise psycopg.OperationalError("server closed the connection")

    def close(self):
        self.closed = True


class PoolTests(unittest.TestCase):
    def setUp(self):
        config.set_for_tests(config.Settings())
        self.opened = []

        def opener(pool):
            def _open():
                c = FakeConn()
                self.opened.append(c)
                pool.stats["connects"] += 1
                return c
            return _open
        self.opener = opener

    def tearDown(self):
        config.set_for_tests(None)

    def make(self, size=2, wait=0.3):
        p = db.ReadPool(size=size, wait_s=wait, require_port=5434)
        p._open = self.opener(p)
        return p

    def test_a_connection_is_reused(self):
        p = self.make()
        with p.connection() as a:
            pass
        with p.connection() as b:
            pass
        self.assertIs(a, b)
        self.assertEqual((p.stats["connects"], p.stats["reused"]), (1, 1))

    def test_the_pool_is_bounded_and_a_waiter_gets_the_released_connection(self):
        p = self.make(size=1, wait=2.0)
        got = []
        with p.connection() as a:
            t = threading.Thread(target=lambda: got.append(p.call(lambda c: c)))
            t.start()
            time.sleep(0.2)
            self.assertEqual(got, [])                                            # waiting, not opening a second connection
            self.assertEqual(len(self.opened), 1)
        t.join(3)
        self.assertEqual(got, [a])

    def test_busy_after_the_wait(self):
        p = self.make(size=1, wait=0.2)
        with p.connection():
            t0 = time.monotonic()
            with self.assertRaises(db.PoolBusy):
                p.call(lambda c: c)
            self.assertGreaterEqual(time.monotonic() - t0, 0.19)
        self.assertEqual(p.stats["busy"], 1)
        p.call(lambda c: c)                                                      # and the pool is fine afterwards

    def test_a_dead_idle_connection_is_replaced_once(self):
        p = self.make()
        with p.connection() as a:
            pass
        a.dead = True
        calls = []

        def work(conn):
            calls.append(conn)
            if conn is a:
                raise psycopg.OperationalError("terminating connection due to administrator command")
            return "ok"
        self.assertEqual(p.call(work), "ok")
        self.assertEqual(len(calls), 2)
        self.assertTrue(a.closed)
        self.assertEqual(p.snapshot()["made"], 1)

    def test_a_failure_on_a_fresh_connection_is_not_retried(self):
        p = self.make()
        calls = []

        def work(conn):
            calls.append(conn)
            raise psycopg.OperationalError("connection refused")
        with self.assertRaises(psycopg.OperationalError):
            p.call(work)
        self.assertEqual(len(calls), 1)
        self.assertEqual(p.snapshot()["made"], 0)                                # the slot was given back

    def test_other_errors_keep_a_healthy_connection(self):
        p = self.make()
        with self.assertRaises(ValueError):
            p.call(lambda c: (_ for _ in ()).throw(ValueError("bug")))
        self.assertEqual(p.snapshot()["idle"], 1)

    def test_a_connection_left_in_a_transaction_is_not_handed_out_again(self):
        p = self.make()
        with p.connection() as a:
            a.info = type("I", (), {"transaction_status": TransactionStatus.INTRANS})()
        with p.connection() as b:
            pass
        self.assertIsNot(a, b)
        self.assertTrue(a.closed)

    def test_an_idle_connection_is_tested_before_it_is_handed_out(self):
        p = self.make()
        with p.connection() as a:
            pass
        a.dead = True
        p._idle[0] = (a, time.monotonic() - 60)                                  # idle for a minute: SELECT 1 first
        with p.connection() as b:
            pass
        self.assertIsNot(a, b)

    def test_a_failed_connect_gives_the_slot_back(self):
        p = db.ReadPool(size=1, wait_s=0.2, require_port=5434)

        def boom():
            raise psycopg.OperationalError("connection refused")
        p._open = boom
        for _ in range(3):
            with self.assertRaises(psycopg.OperationalError):
                p.call(lambda c: c)
        self.assertEqual(p.snapshot()["made"], 0)


class DsnRulesTests(unittest.TestCase):
    def setUp(self):
        config.set_for_tests(config.Settings())
        self.old = os.environ.get("DATABASE_URL_MODELS")

    def tearDown(self):
        config.set_for_tests(None)
        if self.old is None:
            os.environ.pop("DATABASE_URL_MODELS", None)
        else:
            os.environ["DATABASE_URL_MODELS"] = self.old

    def test_a_missing_dsn_names_the_key_only(self):
        os.environ.pop("DATABASE_URL_MODELS", None)
        with self.assertRaises(db.PoolConfigError) as cm:
            db.ReadPool(require_port=5434)._dsn()
        self.assertIn("DATABASE_URL_MODELS", str(cm.exception))

    def test_stage_refuses_a_dsn_that_is_not_the_stage_cluster(self):
        os.environ["DATABASE_URL_MODELS"] = "postgresql://vin_models:SECRETPASSWORD@127.0.0.1:5432/vin_central"
        with self.assertRaises(db.PoolConfigError) as cm:
            db.ReadPool(require_port=5434)._dsn()
        self.assertNotIn("SECRETPASSWORD", str(cm.exception))
        self.assertNotIn("vin_models", str(cm.exception))
        os.environ["DATABASE_URL_MODELS"] = "postgresql://vin_models:x@127.0.0.1:5434/vin_central_stage"
        self.assertIn("5434", db.ReadPool(require_port=5434)._dsn())

    def test_stage_mode_sets_the_required_port_by_itself(self):
        with mock.patch.dict(os.environ, {"VIN_STAGE": "1"}):
            self.assertEqual(db.ReadPool().require_port, 5434)
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("VIN_STAGE", None)
            self.assertIsNone(db.ReadPool().require_port)


class ConfigTests(unittest.TestCase):
    def test_defaults_are_the_contracts_proposals(self):
        s = config.Settings.from_env({})
        self.assertEqual((s.bid_max_age_h, s.fresh_days, s.aging_days, s.trust_order, s.price_workers, s.price_max_pending, s.price_timeout_s),
                         (6.0, 2, 7, "oracle", 2, 4, 30.0))

    def test_keys_are_read_and_checked(self):
        s = config.Settings.from_env({"BID_MAX_AGE_HOURS": "12", "FRESHNESS_FRESH_DAYS": "1", "FRESHNESS_AGING_DAYS": "3", "VIN_TRUST_ORDER": "vin-central"})
        self.assertEqual((s.bid_max_age_h, s.fresh_days, s.aging_days, s.trust_order), (12.0, 1, 3, "vin-central"))
        for env, key in (({"BID_MAX_AGE_HOURS": "abc"}, "BID_MAX_AGE_HOURS"), ({"BID_MAX_AGE_HOURS": "0"}, "BID_MAX_AGE_HOURS"),
                         ({"VIN_TRUST_ORDER": "nope"}, "VIN_TRUST_ORDER"), ({"FRESHNESS_FRESH_DAYS": "5", "FRESHNESS_AGING_DAYS": "2"}, "FRESHNESS_AGING_DAYS"),
                         ({"VIN_DB_POOL_SIZE": "0"}, "VIN_DB_POOL_SIZE"), ({"VIN_PRICE_WORKERS": "1.5"}, "VIN_PRICE_WORKERS")):
            with self.assertRaises(config.SettingsError) as cm:
                config.Settings.from_env(env)
            self.assertIn(key, str(cm.exception))


if __name__ == "__main__":
    unittest.main()
