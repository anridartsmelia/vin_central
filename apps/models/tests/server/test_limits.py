"""The per-class limits answer 429 route_class_full at once; they never queue and never leak a slot."""
from __future__ import annotations

import asyncio
import unittest

import httpx

from platform_models.server import hotswap, identity, limits
from . import helpers as h

KID = "vin-nest-202610"


class LimiterUnit(unittest.TestCase):
    def test_defaults_are_the_policy_classes(self):
        self.assertEqual(limits.DEFAULTS, {"light": 16, "heavy": 4, "ops": 2})

    def test_acquire_release(self):
        lim = limits.ClassLimiter({"light": 2})
        a, b = lim.acquire("light"), lim.acquire("light")
        with self.assertRaises(limits.RouteClassFull) as cm:
            lim.acquire("light")
        self.assertEqual((cm.exception.cls, cm.exception.limit), ("light", 2))
        self.assertGreaterEqual(cm.exception.retry_after_s, 1)
        lim.release(a)
        lim.acquire("light")
        self.assertEqual(lim.snapshot()["light"], {"limit": 2, "in_flight": 2, "peak": 2, "refused": 1})
        lim.release(b)

    def test_classes_are_independent(self):
        lim = limits.ClassLimiter({"heavy": 1})
        lim.acquire("heavy")
        lim.acquire("light")
        lim.acquire("ops")
        with self.assertRaises(limits.RouteClassFull):
            lim.acquire("heavy")

    def test_an_unknown_class_is_not_unlimited(self):
        lim = limits.ClassLimiter({"ops": 1})
        lim.acquire("mystery")
        with self.assertRaises(limits.RouteClassFull):
            lim.acquire("mystery")

    def test_release_never_goes_negative(self):
        lim = limits.ClassLimiter()
        lim.release("light")
        lim.release("nope")
        self.assertEqual(lim.snapshot()["light"]["in_flight"], 0)

    def test_env(self):
        lim = limits.ClassLimiter.from_env({"LIMIT_HEAVY": "7"})
        self.assertEqual(lim.snapshot()["heavy"]["limit"], 7)
        self.assertEqual(lim.snapshot()["light"]["limit"], 16)
        for bad in ("0", "-1", "x"):
            with self.assertRaises(ValueError):
                limits.ClassLimiter.from_env({"LIMIT_LIGHT": bad})


class LimitsOverHttp(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.priv, cls.entry = h.make_keypair(KID)

    def setUp(self):
        identity.KEYRING.keys = identity.parse_trusted_keys(self.entry)
        hotswap.HOLDER.store = None

    def headers(self, role="admin"):
        rid = h.new_rid()
        return {"X-Request-Id": rid, "X-Platform-Identity": h.sign(self.priv, h.claims(rid, role=role))}

    def run_async(self, coro):
        return asyncio.run(coro)

    def test_second_concurrent_request_is_refused_not_queued(self):
        lim = limits.ClassLimiter({"ops": 1})
        app = h.toy_app(limiter=lim)

        async def go():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
                t0 = asyncio.get_running_loop().time()
                first = asyncio.create_task(c.get("/m/ops/runs", headers=self.headers()))
                await asyncio.sleep(0.1)
                second = await c.get("/m/ops/runs", headers=self.headers())
                refused_after = asyncio.get_running_loop().time() - t0
                return await first, second, refused_after

        first, second, refused_after = self.run_async(go())
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 429, second.text)
        b = second.json()
        self.assertEqual(b["code"], "route_class_full")
        self.assertGreaterEqual(b["retry_after_s"], 1)
        self.assertEqual(second.headers["retry-after"], str(b["retry_after_s"]))
        self.assertEqual(h.validate("error.schema.json", b), [], b)
        self.assertLess(refused_after, 0.3, "the refusal must be immediate, not after the first request finished (that would be queueing)")
        self.assertEqual(lim.snapshot()["ops"], {"limit": 1, "in_flight": 0, "peak": 1, "refused": 1})

    def test_a_slot_is_released_when_the_handler_raises(self):
        lim = limits.ClassLimiter({"ops": 1})

        def boom(r):
            @r.get("/m/ops/outcomes/tags")
            async def boom_route():
                raise RuntimeError("handler bug")

        app = h.toy_app([boom], limiter=lim)

        async def go():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://t") as c:
                a = await c.get("/m/ops/outcomes/tags", headers=self.headers())
                b = await c.get("/m/ops/outcomes/tags", headers=self.headers())
                return a, b

        a, b = self.run_async(go())
        self.assertEqual((a.status_code, b.status_code), (500, 500))          # a 500 envelope both times, never a 429: the slot came back
        self.assertEqual(a.json()["code"], "internal_error")
        self.assertNotIn("handler bug", a.text)                                # the cause goes to the log, not to the caller
        self.assertEqual(lim.snapshot()["ops"]["in_flight"], 0)

    def test_unsigned_requests_do_not_take_slots(self):
        lim = limits.ClassLimiter({"ops": 1})
        app = h.toy_app(limiter=lim)

        async def go():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
                return await asyncio.gather(*[c.get("/m/ops/runs") for _ in range(12)])

        rs = self.run_async(go())
        self.assertTrue(all(r.status_code == 401 for r in rs))
        self.assertEqual(lim.snapshot()["ops"], {"limit": 1, "in_flight": 0, "peak": 0, "refused": 0})

    def test_a_forbidden_role_does_not_take_a_slot_either(self):
        lim = limits.ClassLimiter({"ops": 1})
        app = h.toy_app(limiter=lim)

        async def go():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
                return await c.get("/m/ops/runs", headers=self.headers("expert"))

        self.assertEqual(self.run_async(go()).status_code, 403)
        self.assertEqual(lim.snapshot()["ops"]["peak"], 0)


if __name__ == "__main__":
    unittest.main()
