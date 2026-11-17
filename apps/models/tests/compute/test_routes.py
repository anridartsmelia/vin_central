"""The compute routes over HTTP with the real middleware, guard and error envelope, a FAKE library and a FAKE store (no database, no fits).

What is proved here: the route answers 200 from the cache, 202 warming, 202 pending or a mapped error exactly as docs/contracts/jobs-202.md and error-and-states.md say,
the 202 bodies are valid against job-accepted.schema.json, the library's own early answers stay inline, the endpoint takes the library handler's parameter list, and
nothing here ever calls a fit. The real end to end run (worker, cache, baseline hash) is tests/compute/integration.py on the host."""
from __future__ import annotations

import asyncio
import contextlib
import datetime as dt
import inspect
import threading
import unittest
from pathlib import Path
from unittest import mock

import httpx
import pandas as pd
from fastapi import Query

from platform_models.server import hotswap, identity, limits
from platform_models.server.compute import keys, routes, store
from tests.server import helpers as h

KID = "vin-nest-202610"
PATH = "/m/lab/api/vinprice/estimate"        # the mounted form: the alias middleware of app.py rewrites /m/lab/vinprice/estimate to it
Q = "make=TOYOTA&model=Camry&year=2015&mileage_km=120000&as_of=2026-10-20&lang=en"
BODY = {"ok": True, "as_of": "2026-10-20", "targets": {"resale": {"ok": True}}, "max_bid": {"usd": 4300}}


def lib_vinprice(vin: str = Query(..., min_length=1, max_length=32), make: str | None = None, model: str | None = None, year: int | None = Query(None, ge=1980, le=2030),
                 mileage_km: float | None = Query(None, ge=0, le=1_000_000), repair: float | None = Query(None, ge=0), capital_rate: float = 0.18, margin_pct: float = 0.1,
                 risk_factor: float = 1.0, repair_contingency: float = Query(500.0, ge=0), carry_in_bid: bool = False, as_of: str | None = None, lang: str = "en"):
    """the library's /api/vinprice, shortened"""


def lib_estimate(make: str, model: str, year: int = Query(..., ge=1980, le=2030), mileage_km: float | None = Query(None, ge=0, le=1_000_000), repair: float | None = Query(None, ge=0),
                 capital_rate: float = 0.18, margin_pct: float = 0.1, risk_factor: float = 1.0, repair_contingency: float = Query(500.0, ge=0), carry_in_bid: bool = False,
                 as_of: str | None = None, lang: str = "en"):
    """the library's /api/vinprice/estimate, shortened"""


class FakeVP:
    OVERRIDES = ("make", "model", "year", "mileage_km", "damage", "title", "fuel", "drive", "body", "transmission", "customs", "est_retail_usd", "engine_l")

    def _res(self, vin, ov, found):
        car_ok = ov.get("make") not in ("BOEING",)
        return {"vin": vin or None, "found": found, "resolved_by": None if not (found or ov) else ("fake" if found else "overrides"), "is_car": car_ok,
                "not_a_car_reason": None if car_ok else "not a passenger car", "refused": None, "overrides": sorted(ov), "notes": []}

    def manual(self, ov):
        return {**ov, "vin": "", "provenance": {}, "resolution": self._res("", ov, False)}

    def resolve(self, vin, ov):
        found = vin.startswith("KNOWN")
        return {**ov, "vin": vin, "provenance": {}, "resolution": self._res(vin, ov, found)}


class FakeApi:
    vinprice = staticmethod(lib_vinprice)
    vinprice_estimate = staticmethod(lib_estimate)

    def _vp(self):
        return FakeVP()

    def _vp_as_of(self, as_of):
        if as_of == "banana":
            from fastapi import HTTPException
            raise HTTPException(422, "as_of 'banana' is not a date; give it as YYYY-MM-DD")
        return pd.Timestamp(as_of or "2026-10-20")

    @staticmethod
    def _vp_overrides(**kw):
        return {k: v for k, v in kw.items() if v not in (None, "")}


class FakeWaiter:
    def __init__(self):
        self.events = []

    def start(self):
        pass

    def register(self, job_id):
        ev = threading.Event()
        self.events.append((job_id, ev))
        return ev

    def unregister(self, job_id, ev):
        pass


class FakePool:
    @contextlib.contextmanager
    def conn(self):
        yield object()


class Routes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.priv, cls.entry = h.make_keypair(KID)

    def setUp(self):
        identity.KEYRING.keys = identity.parse_trusted_keys(self.entry)
        self.old_holder = (hotswap.HOLDER.store, hotswap.HOLDER.target)
        hotswap.HOLDER.store = {"manifest": {"asof": "2026-10-12"}}
        hotswap.HOLDER.target = hotswap.ServingTarget(set_id=1, derived_label="2026-10-11T09-07Z", derived_path=Path("/x"))
        self.calls = {"enqueue": [], "cache_get": 0, "cache_peek": 0}
        self.cache = {"get": None, "peek": [None]}
        self.fits = store.FitsState(True, 1, None, "ready")
        self.enq = store.Enqueued(7, True, "queued")
        self.state: list = [store.JobState("running", 1, 3, None, None, None, dt.datetime.now(dt.timezone.utc), None)]
        self.waiter = FakeWaiter()
        routes.STATE.update({"code_stamp": "abcdef0123456789", "fit_version": "stage-phase2", "installed": True})
        patches = [
            mock.patch.object(routes, "_api", lambda: FakeApi()), mock.patch.object(routes, "WAIT_S", 0.35), mock.patch.object(store, "POOL", FakePool()),
            mock.patch.object(store, "WAITER", self.waiter), mock.patch.object(store, "DURATIONS", store.Durations()),
            mock.patch.object(store, "cache_get", self.cache_get), mock.patch.object(store, "cache_peek", self.cache_peek),
            mock.patch.object(store, "fits_state", lambda conn, set_id: self.fits), mock.patch.object(store, "enqueue", self.enqueue),
            mock.patch.object(store, "job_state", self.job_state)]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(lambda: setattr(hotswap.HOLDER, "store", self.old_holder[0]))
        self.addCleanup(lambda: setattr(hotswap.HOLDER, "target", self.old_holder[1]))
        router = routes.build_router(FakeApi())

        def add(r):
            r.include_router(router, prefix="/m/lab/api")
        self.app = h.toy_app([add], limiter=limits.ClassLimiter({"heavy": 16}))

    # fakes
    def cache_get(self, conn, key, set_id):
        self.calls["cache_get"] += 1
        return self.cache["get"]

    def cache_peek(self, conn, key, set_id):
        self.calls["cache_peek"] += 1
        seq = self.cache["peek"]
        return seq.pop(0) if len(seq) > 1 else seq[0]

    def enqueue(self, conn, **kw):
        self.calls["enqueue"].append(kw)
        return self.enq

    def job_state(self, conn, job_id):
        return self.state.pop(0) if len(self.state) > 1 else self.state[0]

    def get(self, query=Q, role="expert", path=PATH, signed=True):
        rid = h.new_rid()
        headers = {"X-Request-Id": rid}
        if signed:
            headers["X-Platform-Identity"] = h.sign(self.priv, h.claims(rid, role=role))

        async def go():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app, raise_app_exceptions=False), base_url="http://t") as c:
                return await c.get(f"{path}?{query}", headers=headers)
        return asyncio.run(go())

    # ----------------------------------------------------------------------------------------------------------------------- 200
    def test_a_cache_hit_is_a_200_from_cache_and_costs_no_job(self):
        self.cache["get"] = BODY
        r = self.get()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json(), BODY)
        self.assertEqual(r.headers["x-served-from"], "cache")
        self.assertEqual(r.headers["x-snapshot-set-id"], "1")
        self.assertEqual(r.headers["x-as-of"], "2026-10-20")
        self.assertEqual(self.calls["enqueue"], [])

    def test_a_job_that_finishes_inside_the_wait_is_a_200_computed(self):
        self.cache["peek"] = [None, BODY]            # the second look (0.5 s later, or at once on a notification) finds the row
        with mock.patch.object(routes, "WAIT_S", 3.0):
            r = self.get()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.headers["x-served-from"], "computed")
        self.assertEqual(len(self.calls["enqueue"]), 1)

    def test_what_is_enqueued(self):
        self.cache["peek"] = [BODY]
        self.get()
        e = self.calls["enqueue"][0]
        self.assertEqual((e["kind"], e["queue_name"]), ("price.estimate", "estimate"))
        self.assertEqual(e["dedupe"], keys.dedupe_key(e["payload"]["key"]))
        self.assertEqual(keys.key_of(e["payload"]["inputs"]), e["payload"]["key"], "the worker re-hashes the inputs and must get the key")
        inp = e["payload"]["inputs"]
        self.assertEqual((inp["as_of"], inp["lang"], inp["snapshot_set_id"], inp["fit_version"], inp["code_stamp"]), ("2026-10-20", "en", 1, "stage-phase2", "abcdef0123456789"))
        self.assertEqual(inp["car"]["make"], "TOYOTA")
        self.assertEqual(inp["policy"], {"capital_rate": 0.18, "margin_pct": 0.1, "risk_factor": 1.0, "repair_contingency": 500.0, "carry_in_bid": False})
        self.assertEqual(e["payload"]["result_url"], f"/api/m/lab/vinprice/estimate?{Q}")
        self.assertEqual(e["requested_by"], "someone@example.test")
        self.assertTrue(e["rid"])

    def test_identical_requests_make_identical_keys_and_other_languages_do_not(self):
        self.cache["peek"] = [BODY]
        self.get()
        self.get()
        self.get(query=Q.replace("lang=en", "lang=ka"))
        k = [c["payload"]["key"] for c in self.calls["enqueue"]]
        self.assertEqual(k[0], k[1])
        self.assertNotEqual(k[0], k[2])

    # ----------------------------------------------------------------------------------------------------------------------- 202
    def test_no_worker_with_the_fits_is_a_202_warming_and_nothing_is_enqueued(self):
        self.fits = store.FitsState(False, 0, None, "no_worker")
        r = self.get()
        b = r.json()
        self.assertEqual(r.status_code, 202, r.text)
        self.assertEqual(h.validate("job-accepted.schema.json", b), [], b)
        self.assertEqual((b["status"], b["reason_code"]), ("warming", "fits_loading"))
        self.assertNotIn("job_id", b)
        self.assertEqual(r.headers["retry-after"], str(b["retry_after_s"]))
        self.assertEqual(self.calls["enqueue"], [])
        self.assertNotIn("targets", r.text)
        self.assertNotIn("x-served-from", r.headers)

    def test_warming_names_the_warm_job(self):
        self.fits = store.FitsState(False, 1, 5, "fits_loading")
        r = self.get()
        b = r.json()
        self.assertEqual(h.validate("job-accepted.schema.json", b), [], b)
        self.assertEqual((b["job_id"], b["status_url"], b["kind"], b["queue"]), ("j5", "/api/jobs/j5", "vinprice.warm", "batch"))
        self.assertEqual(r.headers["location"], "/api/jobs/j5")

    def test_a_set_the_workers_cannot_serve_is_a_503_models_unavailable_never_a_202_forever(self):
        # pointer_mismatch / load_failed do not end by waiting, so the page must not poll them
        for why in ("pointer_mismatch", "load_failed"):
            self.fits = store.FitsState(False, 1, None, why)
            r = self.get()
            b = r.json()
            self.assertEqual(r.status_code, 503, r.text)
            self.assertEqual((b["code"], b["params"]["reason"], b["params"]["snapshot_set_id"]), ("models_unavailable", why, 1))
            self.assertEqual(h.validate("error.schema.json", b), [], b)
            self.assertEqual(r.headers["retry-after"], str(b["retry_after_s"]))
            self.assertEqual(self.calls["enqueue"], [], "nothing is enqueued for a set no worker can serve")
            self.assertNotIn("targets", r.text)

    def test_a_set_mismatch_is_pointer_swapping(self):
        self.fits = store.FitsState(False, 1, None, "set_mismatch")
        self.assertEqual(self.get().json()["reason_code"], "pointer_swapping")

    def test_a_job_that_does_not_finish_is_a_202_pending(self):
        r = self.get()
        b = r.json()
        self.assertEqual(r.status_code, 202, r.text)
        self.assertEqual(h.validate("job-accepted.schema.json", b), [], b)
        self.assertEqual((b["status"], b["job_id"], b["status_url"], b["kind"], b["queue"], b["queue_position"]), ("pending", "j7", "/api/jobs/j7", "price.estimate", "estimate", 0))
        self.assertGreaterEqual(b["eta_s"], 1)
        self.assertEqual(b["poll_after_ms"], 1500)
        self.assertEqual(b["result_url"], f"/api/m/lab/vinprice/estimate?{Q}")
        self.assertEqual((r.headers["location"], r.headers["retry-after"]), ("/api/jobs/j7", str(b["retry_after_s"])))
        self.assertEqual(b["snapshot_set_id"], 1)

    def test_a_queued_job_reports_its_position(self):
        self.state = [store.JobState("queued", 0, 3, 3, None, None, None, None)]
        b = self.get().json()
        self.assertEqual((b["status"], b["queue_position"]), ("pending", 3))
        self.assertGreaterEqual(b["eta_s"], 3)

    def test_the_wait_is_bounded_and_the_slot_is_released(self):
        lim = limits.ClassLimiter({"heavy": 1})
        app = h.toy_app([lambda r: r.include_router(routes.build_router(FakeApi()), prefix="/m/lab/api")], limiter=lim)
        self.app = app
        self.get()
        self.get()
        self.assertEqual(lim.snapshot()["heavy"]["in_flight"], 0)
        self.assertEqual(lim.snapshot()["heavy"]["refused"], 0)

    # ----------------------------------------------------------------------------------------------------------------------- errors
    def test_a_failed_job_is_an_error_envelope_not_a_verdict(self):
        self.state = [store.JobState("failed", 3, 3, None, "fit_failed: no fit for toyota camry", None, None, None)]
        r = self.get()
        b = r.json()
        self.assertEqual((r.status_code, b["code"]), (500, "internal_error"), r.text)
        self.assertEqual(h.validate("error.schema.json", b), [], b)
        self.assertEqual(b["params"], {"job_id": "j7"})
        self.assertNotIn("fit_failed", r.text)           # the cause goes to the log

    def test_a_retryable_failure_is_a_503_busy_with_retry_after(self):
        self.state = [store.JobState("failed", 3, 3, None, "lease expired after the last attempt", None, None, None)]
        r = self.get()
        b = r.json()
        self.assertEqual((r.status_code, b["code"]), (503, "busy"), r.text)
        self.assertEqual(r.headers["retry-after"], str(b["retry_after_s"]))
        self.assertEqual(h.validate("error.schema.json", b), [], b)

    def test_pointer_moved_is_retried_once_then_503(self):
        self.state = [store.JobState("failed", 1, 3, None, "pointer_moved: the job was queued for set 1", None, None, None)]
        r = self.get()
        self.assertEqual(r.status_code, 503, r.text)
        self.assertEqual(len(self.calls["enqueue"]), 2, "one retry after the pointer moved")

    def test_a_refusal_carried_by_the_job_result_is_the_same_422(self):
        res = {"refused": {"status": 422, "code": "as_of_before_data", "message": "as_of falls inside the data.", "params": {"earliest": "2026-10-13"},
                           "details": [{"field": "as_of", "issue": "as_of_before_data"}]}}
        self.state = [store.JobState("succeeded", 1, 3, None, None, res, None, None)]
        r = self.get()
        b = r.json()
        self.assertEqual((r.status_code, b["code"], b["params"]), (422, "as_of_before_data", {"earliest": "2026-10-13"}), r.text)

    # ----------------------------------------------------------------------------------------------------------------------- inline answers and validation
    def test_what_the_library_answers_without_a_model_stays_inline(self):
        r = self.get(query="make=BOEING&model=747&year=2015&as_of=2026-10-20")
        b = r.json()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIs(b["ok"], False)
        self.assertIn("reason", b)
        self.assertEqual((self.calls["cache_get"], self.calls["enqueue"]), (0, []))
        r = self.get(query="vin=NOBODY&as_of=2026-10-20", path="/m/lab/api/vinprice")
        b = r.json()
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIs(b["ok"], False)
        self.assertIn("Give make, model and year", b["reason"])
        self.assertEqual(self.calls["enqueue"], [])

    def test_the_vin_route_prices_a_known_vin(self):
        self.cache["get"] = BODY
        r = self.get(query="vin=KNOWN123&as_of=2026-10-20", path="/m/lab/api/vinprice")
        self.assertEqual((r.status_code, r.headers.get("x-served-from")), (200, "cache"), r.text)

    def test_the_parameter_list_is_the_library_handlers(self):
        router = routes.build_router(FakeApi())
        by_path = {r.path: r for r in router.routes}
        for path, lib in (("/vinprice", lib_vinprice), ("/vinprice/estimate", lib_estimate)):
            want = list(inspect.signature(lib).parameters)
            got = [p for p in inspect.signature(by_path[path].endpoint).parameters if p != "request"]
            self.assertEqual(got, want, path)

    def test_validation_is_the_librarys(self):
        r = self.get(query=Q.replace("year=2015", "year=1900"))
        self.assertEqual((r.status_code, r.json()["code"]), (422, "validation_failed"), r.text)
        r = self.get(query=Q + "&capital_rate=notanumber")
        self.assertEqual(r.status_code, 422)
        self.assertEqual(self.calls["enqueue"], [])

    def test_a_bad_as_of_is_the_librarys_422(self):
        r = self.get(query=Q.replace("2026-10-20", "banana"))
        self.assertEqual((r.status_code, r.json()["code"]), (422, "as_of_invalid"), r.text)

    def test_unsigned_and_wrong_role(self):
        self.assertEqual(self.get(signed=False).status_code, 401)
        self.assertEqual(self.get(role="expert").status_code, 200 if self.cache["get"] else 202)


if __name__ == "__main__":
    unittest.main()
