"""INTEGRATION: compute/vin_pricer.py, the pricer that joins the VIN router to the cache and queue. A FAKE store, no database, no library, no fits.

Proved: a cache hit is an `ok` Priced without a job; no ready estimate worker is `warming` (the warm job's id, never a price) without a job; a miss enqueues ONE price.estimate
job under the same key construction as /m/lab/vinprice (default policy, lang en), carrying the caller's request id, e-mail and result URL; the row appearing inside the
wait is `ok`; a job still running after the wait is `pending` with its public id, kind, queue and ETA; retryable failures are `busy`, other failures `error`, a refusal by
the worker is the same ApiError the API would raise; a pointer that moved under the job is retried once; a refused car never reaches the store."""
from __future__ import annotations

import contextlib
import datetime as dt
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pandas as pd

from platform_models.server import hotswap
from platform_models.server.compute import keys, routes, store, vin_pricer
from platform_models.server.identity import ApiError
from platform_models.server.vin import pricing

CAR = {"vin": "4T1BF1FK2EU336816", "make": "TOYOTA", "model": "Camry", "year": 2015, "mileage_km": 180000, "provenance": {}, "decision_use": "ignored",
       "current_bid": 1100, "resolution": {"vin": "4T1BF1FK2EU336816", "found": True, "is_car": True, "refused": None, "overrides": [], "notes": []}}
ASOF = pd.Timestamp("2026-10-20")
MB = SimpleNamespace(DEFAULT_CAPITAL_RATE=0.18, DEFAULT_MARGIN_PCT=0.1, DEFAULT_RISK_FACTOR=1.0, DEFAULT_REPAIR_CONTINGENCY=500.0, DEFAULT_CARRY_IN_BID=False)
BODY = {"ok": True, "as_of": "2026-10-20", "targets": {"resale": {"ok": True}}}


class FakeWaiter:
    def start(self):
        pass

    def register(self, job_id):
        return threading.Event()

    def unregister(self, job_id, ev):
        pass


class FakePool:
    @contextlib.contextmanager
    def conn(self):
        yield object()


class VinPricer(unittest.TestCase):
    def setUp(self):
        self.old = (hotswap.HOLDER.store, hotswap.HOLDER.target)
        hotswap.HOLDER.store = {"manifest": {"asof": "2026-10-12"}}
        hotswap.HOLDER.target = hotswap.ServingTarget(set_id=1, derived_label="2026-10-11T09-07Z", derived_path=Path("/x"))
        routes.STATE.update({"code_stamp": "abcdef0123456789", "fit_version": "stage-phase2", "installed": True})
        self.enqueued: list[dict] = []
        self.cache = {"get": None, "peek": [None]}
        self.fits = store.FitsState(True, 1, None, "ready")
        self.states: list = [store.JobState("running", 1, 3, None, None, None, dt.datetime.now(dt.timezone.utc), None)]
        self.next_job = 7
        patches = [
            mock.patch.object(routes, "_api", lambda: SimpleNamespace(maxbid_mod=MB)), mock.patch.object(routes, "WAIT_S", 0.3),
            mock.patch.object(store, "POOL", FakePool()), mock.patch.object(store, "WAITER", FakeWaiter()), mock.patch.object(store, "DURATIONS", store.Durations()),
            mock.patch.object(store, "cache_get", lambda conn, key, set_id: self.cache["get"]), mock.patch.object(store, "cache_peek", self.peek),
            mock.patch.object(store, "fits_state", lambda conn, set_id: self.fits), mock.patch.object(store, "enqueue", self.enqueue),
            mock.patch.object(store, "job_state", self.job_state)]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(lambda: setattr(hotswap.HOLDER, "store", self.old[0]))
        self.addCleanup(lambda: setattr(hotswap.HOLDER, "target", self.old[1]))
        tok = pricing.CALLER.set(("rid-1", "someone@example.test", "/api/m/vin/4T1BF1FK2EU336816?as_of=2026-10-20"))
        self.addCleanup(lambda: pricing.CALLER.reset(tok))
        self.pricer = vin_pricer.ComputePricer()

    def peek(self, conn, key, set_id):
        seq = self.cache["peek"]
        return seq.pop(0) if len(seq) > 1 else seq[0]

    def enqueue(self, conn, **kw):
        self.enqueued.append(kw)
        jid = self.next_job
        self.next_job += 1
        return store.Enqueued(jid, True, "queued")

    def job_state(self, conn, job_id):
        return self.states.pop(0) if len(self.states) > 1 else self.states[0]

    def price(self, car=CAR, repair=None):
        return self.pricer.price(car, repair=repair, as_of=ASOF)

    # ---------------------------------------------------------------------------------------------------------------------------------
    def test_cache_hit_is_ok_without_a_job(self):
        self.cache["get"] = BODY
        p = self.price()
        self.assertEqual(p.status, "ok")
        self.assertEqual(p.estimate, BODY)
        self.assertEqual(self.enqueued, [])

    def test_no_ready_worker_is_warming_never_a_price(self):
        self.fits = store.FitsState(False, 1, 41, "fits_loading")
        p = self.price()
        self.assertEqual((p.status, p.reason_code, p.job_id), ("warming", "fits_loading", "j41"))
        self.assertIsNone(p.estimate)
        self.assertEqual(self.enqueued, [])
        self.fits = store.FitsState(False, 1, None, "set_mismatch")
        self.assertEqual(self.price().reason_code, "pointer_swapping")

    def test_miss_enqueues_one_job_with_the_lab_key_and_the_caller(self):
        self.cache["peek"] = [None, BODY]                # the row appears on the second look (after one wait slice)
        self.states = [store.JobState("running", 1, 3, None, None, None, None, None)]
        p = self.price(repair=500.0)
        self.assertEqual(p.status, "ok")
        self.assertEqual(len(self.enqueued), 1)
        e = self.enqueued[0]
        policy = {"capital_rate": 0.18, "margin_pct": 0.1, "risk_factor": 1.0, "repair_contingency": 500.0, "carry_in_bid": False}
        want = keys.cache_key(car=keys.drop_unused_bid(keys.normalize(CAR)), as_of="2026-10-20", repair=500.0, policy=policy, lang="en", snapshot_set_id=1,
                              fit_version="stage-phase2", code_stamp="abcdef0123456789")
        self.assertEqual(e["dedupe"], keys.dedupe_key(want))
        self.assertEqual(e["payload"]["key"], want)
        self.assertEqual((e["kind"], e["queue_name"], e["requested_by"], e["rid"]), ("price.estimate", "estimate", "someone@example.test", "rid-1"))
        self.assertEqual(e["payload"]["result_url"], "/api/m/vin/4T1BF1FK2EU336816?as_of=2026-10-20")
        self.assertNotIn("current_bid", e["payload"]["inputs"]["car"])        # an ignored bid never reaches the key or the worker

    def test_running_after_the_wait_is_pending_with_its_job(self):
        self.states = [store.JobState("running", 1, 3, None, None, None, dt.datetime.now(dt.timezone.utc), None)]
        p = self.price()
        self.assertEqual((p.status, p.job_id, p.kind, p.queue), ("pending", "j7", "price.estimate", "estimate"))
        self.assertEqual(p.queue_position, 0)
        self.assertGreaterEqual(p.eta_s, 1)
        self.assertEqual(p.retry_after_s, routes.RETRY_AFTER_S)

    def test_queued_after_the_wait_carries_its_position(self):
        self.states = [store.JobState("queued", 0, 3, 3, None, None, None, None)]
        p = self.price()
        self.assertEqual((p.status, p.queue_position), ("pending", 3))

    def test_failures(self):
        for err, status in (("lease expired", "busy"), ("fits_loading: not ready", "busy"), ("fit_failed: boom", "error"), ("internal_error: x", "error")):
            self.enqueued.clear()
            self.states = [store.JobState("failed", 3, 3, None, err, None, None, None)]
            p = self.price()
            self.assertEqual(p.status, status, err)
            self.assertIsNone(p.estimate)

    def test_a_refusal_by_the_worker_is_the_same_422(self):
        refused = {"refused": {"status": 422, "code": "as_of_before_data", "message": "as_of falls inside the data", "params": {"earliest": "2026-10-01"}}}
        self.states = [store.JobState("succeeded", 1, 3, None, None, refused, None, None)]
        with self.assertRaises(ApiError) as cm:
            self.price()
        self.assertEqual((cm.exception.status, cm.exception.code), (422, "as_of_before_data"))

    def test_pointer_moved_is_retried_once(self):
        self.states = [store.JobState("failed", 1, 3, None, "pointer_moved: the serving set changed", None, None, None)]
        p = self.price()
        self.assertEqual(p.status, "busy")           # moved twice
        self.assertEqual(len(self.enqueued), 2)
        self.assertIn("pointer_moved twice", p.why)

    def test_a_refused_car_never_reaches_the_store(self):
        car = {**CAR, "resolution": {**CAR["resolution"], "refused": "no model for this make"}}
        p = self.price(car)
        self.assertEqual((p.status, p.why), ("refused", "no model for this make"))
        self.assertEqual(self.enqueued, [])

    def test_no_serving_target_is_busy(self):
        hotswap.HOLDER.target = None
        self.assertEqual(self.price().status, "busy")

    def test_install_sets_the_pricer(self):
        try:
            self.assertTrue(vin_pricer.install())
            self.assertIsInstance(pricing.pricer(), vin_pricer.ComputePricer)
        finally:
            pricing.set_pricer(None)


if __name__ == "__main__":
    unittest.main()
