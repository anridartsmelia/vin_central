"""Startup rules (fail fast, exit 78), ETag matching, /readyz body, body limit on a chunked upload, the alias table."""
from __future__ import annotations

import asyncio
import contextlib
import io
import json
import unittest

import httpx
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from platform_models.server import app as appmod
from platform_models.server import cards, hotswap, identity, legacy_mount, readiness
from . import helpers as h

KID = "vin-nest-202610"


def refused(fn, *a, **k) -> str:
    """Call `fn`, require that it exits with code 78, and return what it wrote to stderr."""
    err = io.StringIO()
    with contextlib.redirect_stderr(err):
        try:
            fn(*a, **k)
        except SystemExit as e:
            assert e.code == 78, e.code
            return err.getvalue()
    raise AssertionError(f"{fn.__name__} did not exit")


class EnvironmentRules(unittest.TestCase):
    def test_vinprice_warm_is_forced_to_zero(self):
        env = {"VINPRICE_WARM": "1"}
        appmod._prepare_environment(env)
        self.assertEqual(env["VINPRICE_WARM"], "0")

    def test_stage_oracle_url(self):
        env = {"VIN_STAGE": "1"}
        appmod._prepare_environment(env)
        self.assertEqual(env["VIN_ORACLE_URL"], "http://127.0.0.1:9")          # a closed port: a leak fails loudly
        msg = refused(appmod._prepare_environment, {"VIN_STAGE": "1", "VIN_ORACLE_URL": "http://127.0.0.1:8110"})
        self.assertIn("8110", msg)
        keep = {"VIN_STAGE": "1", "VIN_ORACLE_URL": "http://127.0.0.1:9"}
        appmod._prepare_environment(keep)
        self.assertEqual(keep["VIN_ORACLE_URL"], "http://127.0.0.1:9")

    def test_non_stage_leaves_the_oracle_url_alone(self):
        env = {}
        appmod._prepare_environment(env)
        self.assertNotIn("VIN_ORACLE_URL", env)


class ConfigRules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.priv, cls.entry = h.make_keypair(KID)

    def good(self, **over):
        env = {"PYTHON_TRUSTED_KEYS": self.entry, "DATABASE_URL_MODELS": "postgresql://u:p@127.0.0.1:5434/d", "VIN_STAGE": "1",
               "VIN_PLATFORM_ROLE": "api", "HOST": "127.0.0.1", "PORT": "8199"}
        env.update(over)
        return {k: v for k, v in env.items() if v is not None}

    def test_a_good_stage_environment_loads(self):
        cfg = appmod.load_config(self.good())
        self.assertTrue(cfg.stage)
        self.assertEqual(cfg.role, "api")
        self.assertEqual(sorted(identity.KEYRING.keys), [KID])

    def test_refusals_name_the_key_not_the_value(self):
        cases = {
            "PYTHON_TRUSTED_KEYS": self.good(PYTHON_TRUSTED_KEYS=None),
            "DATABASE_URL_MODELS": self.good(DATABASE_URL_MODELS=None),
            "VIN_PLATFORM_ROLE": self.good(VIN_PLATFORM_ROLE="batch"),
            "loopback": self.good(HOST="0.0.0.0"),
            "ASSERTION_PRIVATE_KEY": self.good(ASSERTION_PRIVATE_KEY="TOPSECRETVALUE"),
            "JWT_SECRET": self.good(JWT_SECRET="TOPSECRETVALUE"),
            "DATA_ROOT": self.good(DATA_ROOT="/tmp"),
        }
        for want, env in cases.items():
            with self.subTest(want=want):
                msg = refused(appmod.load_config, env)
                self.assertIn(want, msg)
                self.assertNotIn("TOPSECRETVALUE", msg)

    def test_a_role_is_required_on_stage_only(self):
        refused(appmod.load_config, self.good(VIN_PLATFORM_ROLE=None))
        appmod.load_config(self.good(VIN_STAGE=None, VIN_PLATFORM_ROLE=None, DATA_ROOT=None, HOST="0.0.0.0"))

    def test_estimate_role_is_allowed(self):
        self.assertEqual(appmod.load_config(self.good(VIN_PLATFORM_ROLE="estimate")).role, "estimate")


class CardsEtag(unittest.TestCase):
    def test_matches(self):
        m = cards._matches
        self.assertTrue(m('"abc"', '"abc"'))
        self.assertTrue(m('W/"abc"', '"abc"'))
        self.assertTrue(m('"x", "abc" ,"y"', '"abc"'))
        self.assertTrue(m("*", '"abc"'))
        self.assertFalse(m('"abd"', '"abc"'))
        self.assertFalse(m("", '"abc"'))
        self.assertFalse(m(None, '"abc"'))

    def test_etag_and_304(self):
        a = FastAPI()

        @a.get("/x")
        def x(request: Request):
            return cards._with_etag(request, {"b": [1, 2], "a": "ა"})

        tc = TestClient(a)
        r1 = tc.get("/x")
        self.assertEqual(r1.status_code, 200)
        etag = r1.headers["etag"]
        self.assertRegex(etag, r'^"[0-9a-f]{32}"$')
        self.assertIn("must-revalidate", r1.headers["cache-control"])
        r2 = tc.get("/x", headers={"If-None-Match": etag})
        self.assertEqual((r2.status_code, r2.content, r2.headers["etag"]), (304, b"", etag))
        r3 = tc.get("/x", headers={"If-None-Match": '"other"'})
        self.assertEqual((r3.status_code, r3.headers["etag"]), (200, etag))
        self.assertEqual(r1.content, r3.content)


class ReadyzBody(unittest.TestCase):
    def setUp(self):
        hotswap.HOLDER = hotswap.Holder()
        readiness.STATE.state, readiness.STATE.reason = "loading", "memory_low"
        identity.LastSkew.value = None

    def test_not_ready_is_status_only(self):
        b = readiness.status_body()
        self.assertEqual((b["status"], b["state"], b["reason"], b["store_generation"]), ("not_ready", "loading", "memory_low", 0))
        self.assertEqual(set(b), {"status", "state", "reason", "store_generation", "last_assertion_skew_s"})

    def test_ready_and_swapping(self):
        hotswap.HOLDER.store = {"manifest": {}}
        hotswap.HOLDER.generation = 3
        b = readiness.status_body()
        self.assertEqual((b["status"], b["state"], b["reason"], b["store_generation"]), ("ready", "ready", None, 3))
        hotswap.HOLDER.swapping = True
        self.assertEqual(readiness.status_body()["state"], "swapping")
        self.assertEqual(readiness.status_body()["status"], "ready")          # swapping is informational: the old store keeps serving

    def test_no_data_in_the_body(self):
        hotswap.HOLDER.store = {"manifest": {"asof": "2026-10-12"}}
        hotswap.HOLDER.target = hotswap.ServingTarget(5, "2026-10-11T09-07Z", __import__("pathlib").Path("/x"))
        body = json.dumps(readiness.status_body())
        self.assertNotIn("2026", body)
        self.assertNotIn("/x", body)


class AliasTable(unittest.TestCase):
    def test_published_form_is_rewritten_and_mounted_form_is_not_published(self):
        seen = []

        async def inner(scope, receive, send):
            seen.append(scope["path"])

        mw = legacy_mount.AliasMiddleware(inner, {"/m/lab/meta": "/m/lab/api/meta"})

        async def go():
            for p in ("/m/lab/meta", "/m/lab/api/meta", "/m/lab/other", "/m/models"):
                await mw({"type": "http", "path": p, "raw_path": p.encode(), "headers": []}, None, None)
        asyncio.run(go())
        self.assertEqual(seen[0], "/m/lab/api/meta")
        self.assertEqual(seen[1], "/m/lab/api/__not_published__")        # the mounted form is not a published path
        self.assertEqual(seen[2:], ["/m/lab/other", "/m/models"])


class ChunkedBodyLimit(unittest.TestCase):
    def test_a_chunked_upload_over_the_limit_is_413(self):
        priv, entry = h.make_keypair(KID)
        identity.KEYRING.keys = identity.parse_trusted_keys(entry)
        hotswap.HOLDER.store = None
        app = h.toy_app()

        async def chunks():
            for _ in range(40):
                yield b"y" * 65536

        async def go():
            rid = h.new_rid()
            hdr = {"X-Request-Id": rid, "X-Platform-Identity": h.sign(priv, h.claims(rid, role="superadmin"))}
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://t") as c:
                return await c.post("/m/ops/jobs", headers=hdr, content=chunks())     # no content-length: counted while streaming

        r = asyncio.run(go())
        self.assertEqual(r.status_code, 413, r.text[:200])
        self.assertEqual(r.json()["code"], "payload_too_large")


if __name__ == "__main__":
    unittest.main()
