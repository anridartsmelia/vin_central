"""The database side of the compute path with fake connections: the pool, the waiter, the workers' state, the job state and its error codes."""
from __future__ import annotations

import types
import unittest

import psycopg

from platform_models.server.compute import store
from platform_models.server.identity import ApiError


class FakeConn:
    def __init__(self):
        self.closed = False
        self.broken = False
        self.executed = []
        self.info = types.SimpleNamespace(transaction_status=psycopg.pq.TransactionStatus.IDLE)

    def execute(self, q, params=None):
        self.executed.append(q)

    def close(self):
        self.closed = True


class Pool(unittest.TestCase):
    def test_reuse(self):
        p = store.Pool(size=2, factory=FakeConn)
        with p.conn() as a:
            pass
        with p.conn() as b:
            self.assertIs(a, b)

    def test_bounded_and_busy_when_exhausted(self):
        p = store.Pool(size=1, factory=FakeConn, wait_s=0.2)
        with p.conn():
            with self.assertRaises(ApiError) as cm:
                with p.conn():
                    pass
        self.assertEqual((cm.exception.status, cm.exception.code), (503, "busy"))
        self.assertGreaterEqual(cm.exception.retry_after_s, 1)

    def test_a_failed_connection_is_closed_and_replaced(self):
        made = []

        def factory():
            c = FakeConn()
            made.append(c)
            return c

        p = store.Pool(size=1, factory=factory)
        with self.assertRaises(psycopg.OperationalError):
            with p.conn():
                raise psycopg.OperationalError("server closed the connection")
        self.assertTrue(made[0].closed)
        with p.conn() as c:
            self.assertIsNot(c, made[0])
        self.assertEqual(len(made), 2)

    def test_a_connection_left_in_a_transaction_is_not_returned(self):
        made = []

        def factory():
            c = FakeConn()
            made.append(c)
            return c

        p = store.Pool(size=1, factory=factory)
        with p.conn() as c:
            c.info = types.SimpleNamespace(transaction_status=psycopg.pq.TransactionStatus.INTRANS)
        self.assertTrue(made[0].closed)

    def test_a_factory_that_fails_does_not_leak_a_slot(self):
        calls = {"n": 0}

        def factory():
            calls["n"] += 1
            if calls["n"] == 1:
                raise psycopg.OperationalError("connection refused")
            return FakeConn()

        p = store.Pool(size=1, factory=factory, wait_s=0.2)
        with self.assertRaises(psycopg.OperationalError):
            with p.conn():
                pass
        with p.conn():
            pass


class Waiter(unittest.TestCase):
    def make(self):
        w = store.JobWaiter(factory=lambda: None)
        w.start = lambda: None            # no thread: the wake logic is what is tested here
        return w

    def test_wake_one_or_all(self):
        w = self.make()
        a, b = w.register(5), w.register(6)
        w._wake(5)
        self.assertTrue(a.is_set())
        self.assertFalse(b.is_set())
        w._wake(None)
        self.assertTrue(b.is_set())

    def test_two_waiters_of_one_job_both_wake(self):
        w = self.make()
        a, b = w.register(5), w.register(5)
        w._wake(5)
        self.assertTrue(a.is_set() and b.is_set())

    def test_unregister(self):
        w = self.make()
        a = w.register(5)
        w.unregister(5, a)
        w._wake(5)
        self.assertFalse(a.is_set())
        self.assertEqual(w._events, {})


class Rows:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0] if self.rows else None


class Conn(FakeConn):
    def __init__(self, rows):
        super().__init__()
        self.rows = rows

    def execute(self, q, params=None):
        return Rows(self.rows)


class FitsState(unittest.TestCase):
    def test_ready_when_a_fresh_worker_holds_the_serving_set(self):
        st = store.fits_state(Conn([{"snapshot_set_id": 1, "summary": {"fits_ready": True}}]), 1)
        self.assertEqual((st.ready, st.workers, st.reason), (True, 1, "ready"))

    def test_not_ready_for_another_set(self):
        st = store.fits_state(Conn([{"snapshot_set_id": 2, "summary": {"fits_ready": True}}]), 1)
        self.assertEqual((st.ready, st.reason), (False, "set_mismatch"))

    def test_a_worker_without_the_fits_names_its_warm_job(self):
        st = store.fits_state(Conn([{"snapshot_set_id": 1, "summary": {"fits_ready": False, "warm_job": 5, "reason": "fits_missing"}}]), 1)
        self.assertEqual((st.ready, st.warm_job, st.reason), (False, 5, "fits_loading"))

    def test_no_worker(self):
        st = store.fits_state(Conn([]), 1)
        self.assertEqual((st.ready, st.workers, st.reason, st.warm_job), (False, 0, "no_worker", None))

    def test_one_ready_worker_is_enough(self):
        st = store.fits_state(Conn([{"snapshot_set_id": 1, "summary": {"fits_ready": False}}, {"snapshot_set_id": 1, "summary": {"fits_ready": True}}]), 1)
        self.assertTrue(st.ready)

    def test_a_worker_that_cannot_serve_the_set_is_stuck_not_loading(self):
        # After a pointer move to a set the library does not serve, every worker says pointer_mismatch and nothing will ever end it
        st = store.fits_state(Conn([{"snapshot_set_id": 1, "summary": {"fits_ready": False, "reason": "pointer_mismatch"}}]), 1)
        self.assertEqual((st.ready, st.workers, st.reason), (False, 1, "pointer_mismatch"))
        st = store.fits_state(Conn([{"snapshot_set_id": 1, "summary": {"fits_ready": False, "reason": "load_failed"}}]), 1)
        self.assertEqual(st.reason, "load_failed")

    def test_stuck_only_when_every_worker_of_the_set_gave_up(self):
        rows = [{"snapshot_set_id": 1, "summary": {"fits_ready": False, "reason": "pointer_mismatch"}},
                {"snapshot_set_id": 1, "summary": {"fits_ready": False, "reason": "fits_missing", "warm_job": 3}}]
        self.assertEqual(store.fits_state(Conn(rows), 1).reason, "fits_loading", "a worker that is still loading may yet make it")
        rows[1]["summary"]["reason"] = "pointer_mismatch"
        self.assertEqual(store.fits_state(Conn(rows), 1).reason, "pointer_mismatch")
        self.assertTrue(store.fits_state(Conn(rows + [{"snapshot_set_id": 1, "summary": {"fits_ready": True}}]), 1).ready, "one ready worker wins")
        # a worker row of ANOTHER set does not count for this one
        self.assertEqual(store.fits_state(Conn([{"snapshot_set_id": 2, "summary": {"fits_ready": False, "reason": "pointer_mismatch"}}]), 1).reason, "set_mismatch")

    def test_the_sql_ignores_a_silent_worker(self):
        c = Conn([])
        seen = {}
        orig = c.execute

        def spy(q, params=None):
            seen["q"], seen["p"] = q, params
            return orig(q, params)
        c.execute = spy
        store.fits_state(c, 1)
        self.assertIn("status = 'running'", seen["q"])
        self.assertIn("updated_at >", seen["q"])
        self.assertEqual(seen["p"], (store.WORKER_KIND, store.WORKER_FRESH_S))


class JobStateCodes(unittest.TestCase):
    def st(self, error):
        return store.JobState("failed", 3, 3, None, error, None, None, None)

    def test_codes_a_worker_writes(self):
        for code in ("fit_failed", "store_unavailable", "pointer_moved", "fits_loading", "cancelled_by_admin", "internal_error", "promote_gate_failed"):
            self.assertEqual(self.st(f"{code}: some sentence").error_code, code)

    def test_the_databases_own_texts(self):
        self.assertEqual(self.st("lease expired after the last attempt").error_code, "lease_expired")
        self.assertEqual(self.st("fit_failed: x | lease expired, requeued | lease expired after the last attempt").error_code, "fit_failed")

    def test_anything_else_is_internal_error(self):
        self.assertEqual(self.st("boom").error_code, "internal_error")
        self.assertEqual(self.st("ValueError: nope").error_code, "internal_error")
        self.assertIsNone(self.st(None).error_code)


class Durations(unittest.TestCase):
    def test_median_and_default(self):
        d = store.Durations()
        self.assertEqual(d.median(), store.DEFAULT_JOB_S)
        for s in (4.0, 6.0, 8.0):
            d.add(s)
        self.assertEqual(d.median(), 6.0)
        d.add(-1)
        d.add(99999)
        self.assertEqual(d.median(), 6.0)          # nonsense is ignored


if __name__ == "__main__":
    unittest.main()
