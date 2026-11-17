"""The ES256 verifier, the key set, the guard and the error envelope (docs/contracts/identity-assertion.md, error-and-states.md).

Run on the host:  python -m unittest discover -s tests/server -p 'test_*.py' -v   (from apps/models, venv-models, PYTHONPATH = apps/models + the staged lab)
Nothing here needs Postgres or the demand-lab library: the verifier and the guard are exercised with throw-away keys and a toy app that carries
the production middleware, error handlers and gate.
"""
from __future__ import annotations

import base64
import time
import unittest

import jwt
from fastapi.testclient import TestClient

from platform_models.server import hotswap, identity, limits
from . import helpers as h

KID = "vin-nest-202610"


def keyset(*pairs):
    return identity.parse_trusted_keys(h.trusted(*pairs))


class VerifyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.priv, cls.entry = h.make_keypair(KID)
        cls.keys = keyset(cls.entry)
        cls.other, _ = h.make_keypair(KID)

    def ok(self, token, rid, now=None):
        return identity.verify_assertion(token, rid, self.keys, now)

    def bad(self, token, rid, code="assertion_invalid", now=None):
        with self.assertRaises(identity.AssertionRejected) as cm:
            self.ok(token, rid, now)
        self.assertEqual(cm.exception.code, code, cm.exception.reason)
        self.assertEqual(cm.exception.status, 401)
        if token:
            self.assertNotIn(str(token)[:20], cm.exception.message)   # the message never echoes the token
        return cm.exception

    # ---- the happy path and its claims
    def test_valid_assertion(self):
        rid = h.new_rid()
        i = self.ok(h.sign(self.priv, h.claims(rid, role="superadmin")), rid)
        self.assertEqual((i.sub, i.role, i.rid, i.kid), ("7", "superadmin", rid, KID))
        self.assertEqual(i.scopes, identity.ROLE_SCOPES["superadmin"])

    def test_every_role(self):
        for role in ("expert", "admin", "superadmin"):
            rid = h.new_rid()
            self.assertEqual(self.ok(h.sign(self.priv, h.claims(rid, role=role)), rid).role, role)

    def test_scopes_may_be_a_subset_of_the_role(self):
        rid = h.new_rid()
        self.ok(h.sign(self.priv, h.claims(rid, role="admin", scopes=["models:read"])), rid)

    # ---- step 1
    def test_missing(self):
        self.bad(None, h.new_rid(), "assertion_missing")
        self.bad("", h.new_rid(), "assertion_missing")

    # ---- step 2: the JOSE header
    def test_malformed_tokens(self):
        rid = h.new_rid()
        for t in ("x", "a.b", "a.b.c.d", "..", "!!!.???.***", h.b64u({"alg": "ES256"}) + "..", "A" * 5000):
            self.bad(t, rid)

    def test_alg_none_hs256_and_others_are_refused(self):
        rid = h.new_rid()
        c = h.claims(rid)
        self.bad(h.forged({"alg": "none", "typ": "JWT", "kid": KID}, c, b""), rid)
        self.bad(h.forged({"alg": "HS256", "typ": "JWT", "kid": KID}, c), rid)
        # the classic key-confusion attack: HS256 with the PEM of the public key as the HMAC secret
        pem = base64.b64decode(self.entry.split(":", 1)[1])
        import hashlib
        import hmac
        signing = f"{h.b64u({'alg': 'HS256', 'typ': 'JWT', 'kid': KID})}.{h.b64u(c)}"
        sig = hmac.new(pem, signing.encode(), hashlib.sha256).digest()
        self.bad(f"{signing}.{h.b64u(sig)}", rid)
        self.bad(h.forged({"alg": "ES384", "typ": "JWT", "kid": KID}, c), rid)
        self.bad(h.forged({"alg": "es256", "typ": "JWT", "kid": KID}, c), rid)

    def test_header_members(self):
        rid = h.new_rid()
        c = h.claims(rid)
        for extra in ({"crit": ["x"]}, {"jku": "https://x.invalid/k"}, {"jwk": {"kty": "EC"}}, {"x5u": "https://x.invalid"}, {"x5c": ["AA"]}, {"cty": "x"}):
            self.bad(h.sign(self.priv, c, headers=extra), rid)
        self.bad(h.forged({"alg": "ES256", "typ": "at+jwt", "kid": KID}, c), rid)
        self.bad(h.forged({"alg": "ES256", "kid": KID}, c), rid)                   # typ is required
        self.bad(h.forged({"alg": "ES256", "typ": "JWT"}, c), rid)                 # so is kid

    def test_kid(self):
        rid = h.new_rid()
        self.bad(h.sign(self.priv, h.claims(rid, kid="vin-nest-209999"), kid="vin-nest-209999"), rid)   # not trusted
        self.bad(h.sign(self.priv, h.claims(rid, kid="vin-nest-209999")), rid)                          # claim differs from header
        self.bad(h.forged({"alg": "ES256", "typ": "JWT", "kid": 7}, h.claims(rid)), rid)              # not a string

    # ---- step 3: the signature
    def test_signature(self):
        rid = h.new_rid()
        self.bad(h.sign(self.other, h.claims(rid)), rid)                         # signed by a key that is not the trusted one
        good = h.sign(self.priv, h.claims(rid, role="expert"))
        head, body, sig = good.split(".")
        tampered = h.b64u(h.claims(rid, role="superadmin"))
        self.bad(f"{head}.{tampered}.{sig}", rid)                                # a real signature over other claims
        self.bad(f"{head}.{body}.{sig[:-4]}AAAA", rid)

    # ---- step 4
    def test_iss_aud(self):
        rid = h.new_rid()
        self.bad(h.sign(self.priv, h.claims(rid, aud="vin-other")), rid)
        self.bad(h.sign(self.priv, h.claims(rid, aud=["vin-models"])), rid)
        self.bad(h.sign(self.priv, h.claims(rid, iss="someone")), rid)
        self.bad(h.sign(self.priv, h.claims(rid, iss=...)), rid)

    # ---- step 5: time
    def test_expiry_and_leeway(self):
        rid = h.new_rid()
        now = time.time()
        old = h.sign(self.priv, h.claims(rid, now=now - 70))          # exp = now - 10
        self.bad(old, rid, "assertion_expired", now=now)
        edge = h.sign(self.priv, h.claims(rid, now=now - 63))         # exp = now - 3: inside the 5 s leeway
        self.ok(edge, rid, now=now)
        gone = h.sign(self.priv, h.claims(rid, now=now - 66))         # exp = now - 6
        self.bad(gone, rid, "assertion_expired", now=now)

    def test_iat_in_the_future(self):
        rid = h.new_rid()
        now = time.time()
        self.bad(h.sign(self.priv, h.claims(rid, now=now + 30)), rid, now=now)
        self.ok(h.sign(self.priv, h.claims(rid, now=now + 3)), rid, now=now)

    def test_lifetime_is_exactly_60_seconds(self):
        rid = h.new_rid()
        now = int(time.time())
        for life in (59, 61, 120, 3600):
            self.bad(h.sign(self.priv, h.claims(rid, now=now, exp=now + life)), rid)

    def test_time_claims_must_be_integers(self):
        rid = h.new_rid()
        now = int(time.time())
        self.bad(h.sign(self.priv, h.claims(rid, now=now, iat=float(now), exp=float(now + 60))), rid)
        self.bad(h.sign(self.priv, h.claims(rid, now=now, iat=True)), rid)
        self.bad(h.sign(self.priv, h.claims(rid, now=now, exp=str(now + 60))), rid)

    # ---- step 6
    def test_claim_set_is_exact(self):
        rid = h.new_rid()
        self.bad(h.sign(self.priv, h.claims(rid, extra="x")), rid)
        for name in ("sub", "email", "role", "scopes", "rid", "iat", "exp", "kid"):
            self.bad(h.sign(self.priv, h.claims(**{name: ...})), rid)

    def test_role_and_scopes(self):
        rid = h.new_rid()
        self.bad(h.sign(self.priv, h.claims(rid, role="viewer")), rid)
        self.bad(h.sign(self.priv, h.claims(rid, role=["admin"])), rid)
        self.bad(h.sign(self.priv, h.claims(rid, role="expert", scopes=["models:read", "ops:read"])), rid)    # a scope above the role
        self.bad(h.sign(self.priv, h.claims(rid, role="admin", scopes=["ops:run"])), rid)
        self.bad(h.sign(self.priv, h.claims(rid, scopes=[])), rid)
        self.bad(h.sign(self.priv, h.claims(rid, scopes=["models:read", "models:read"])), rid)
        self.bad(h.sign(self.priv, h.claims(rid, scopes="models:read")), rid)
        self.bad(h.sign(self.priv, h.claims(rid, scopes=["models:read", 1])), rid)

    def test_sub_email_rid_shapes(self):
        rid = h.new_rid()
        self.bad(h.sign(self.priv, h.claims(rid, sub="abc")), rid)
        self.bad(h.sign(self.priv, h.claims(rid, sub=7)), rid)
        self.bad(h.sign(self.priv, h.claims(rid, sub="1" * 19)), rid)
        self.bad(h.sign(self.priv, h.claims(rid, email="a")), rid)
        self.bad(h.sign(self.priv, h.claims(rid, email="e" * 200)), rid)
        self.bad(h.sign(self.priv, h.claims(rid="short")), "short")
        self.bad(h.sign(self.priv, h.claims(rid="has spaces in it!")), "has spaces in it!")

    # ---- step 7
    def test_rid_must_equal_the_header(self):
        rid = h.new_rid()
        t = h.sign(self.priv, h.claims(rid))
        self.bad(t, h.new_rid())
        self.bad(t, None)
        self.bad(t, "")

    # ---- bookkeeping
    def test_skew_is_measured(self):
        rid = h.new_rid()
        now = time.time()
        i = self.ok(h.sign(self.priv, h.claims(rid, now=now - 2)), rid, now=now)
        self.assertAlmostEqual(i.skew_s, 2.0, delta=1.0)
        self.assertAlmostEqual(identity.LastSkew.value, i.skew_s, places=6)

    def test_a_token_is_not_logged_or_echoed(self):
        rid = h.new_rid()
        t = h.sign(self.priv, h.claims(rid, role="viewer"))
        e = self.bad(t, rid)
        self.assertNotIn(t, repr(e.__dict__))


class KeySetTests(unittest.TestCase):
    def test_two_keys_for_a_rotation(self):
        _, a = h.make_keypair("vin-nest-202610")
        _, b = h.make_keypair("vin-nest-202611")
        self.assertEqual(sorted(keyset(a, b)), ["vin-nest-202610", "vin-nest-202611"])

    def test_refusals(self):
        _, a = h.make_keypair("vin-nest-202610")
        _, b = h.make_keypair("vin-nest-202611")
        _, c = h.make_keypair("vin-nest-202612")
        for raw in (None, "", "   ", ",,"):
            with self.assertRaises(identity.ConfigError):
                identity.parse_trusted_keys(raw)
        with self.assertRaises(identity.ConfigError):        # more than two
            keyset(a, b, c)
        with self.assertRaises(identity.ConfigError):        # the same kid twice
            keyset(a, a)
        with self.assertRaises(identity.ConfigError):        # no kid
            identity.parse_trusted_keys(a.split(":", 1)[1])
        with self.assertRaises(identity.ConfigError):        # a bad kid
            identity.parse_trusted_keys("UPPER:" + a.split(":", 1)[1])
        with self.assertRaises(identity.ConfigError):        # not base64
            identity.parse_trusted_keys("vin-nest-202610:!!!")
        with self.assertRaises(identity.ConfigError):        # base64 of something that is not a key
            identity.parse_trusted_keys("vin-nest-202610:" + base64.b64encode(b"hello").decode())

    def test_a_private_key_or_another_curve_is_refused(self):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        priv = ec.generate_private_key(ec.SECP256R1())
        pem = priv.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        with self.assertRaises(identity.ConfigError):
            identity.parse_trusted_keys("vin-nest-202610:" + base64.b64encode(pem).decode())
        p384 = ec.generate_private_key(ec.SECP384R1()).public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        with self.assertRaises(identity.ConfigError):
            identity.parse_trusted_keys("vin-nest-202610:" + base64.b64encode(p384).decode())

    def test_the_process_must_not_hold_nest_secrets(self):
        identity.refuse_forbidden_secrets({"PATH": "/usr/bin"})
        for k in identity.FORBIDDEN_ENV:
            with self.assertRaises(identity.ConfigError) as cm:
                identity.refuse_forbidden_secrets({k: "x"})
            self.assertIn(k, str(cm.exception))
            self.assertNotIn("x", str(cm.exception).replace(k, ""))   # names the key, never the value


class GuardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.priv, cls.entry = h.make_keypair(KID)

    def setUp(self):
        identity.KEYRING.keys = keyset(self.entry)
        hotswap.HOLDER.store = None
        limits.LIMITER = limits.ClassLimiter()
        self.client = TestClient(h.toy_app(), raise_server_exceptions=False)

    def call(self, method, path, role="admin", *, rid=None, **kw):
        rid = rid or h.new_rid()
        headers = {"X-Request-Id": rid, "X-Platform-Identity": h.sign(self.priv, h.claims(rid, role=role))}
        headers.update(kw.pop("headers", {}))
        return self.client.request(method, path, headers=headers, **kw), rid

    def envelope(self, r, rid, status, code):
        self.assertEqual(r.status_code, status, r.text)
        b = r.json()
        self.assertEqual(b["code"], code, b)
        self.assertEqual(b["statusCode"], status)
        self.assertEqual(b["rid"], rid)
        self.assertEqual(r.headers["x-request-id"], rid)
        self.assertEqual(h.validate("error.schema.json", b), [], b)
        return b

    def test_401_envelopes(self):
        rid = h.new_rid()
        r = self.client.get("/m/ops/monitor", headers={"X-Request-Id": rid})
        self.envelope(r, rid, 401, "assertion_missing")
        r = self.client.get("/m/ops/monitor", headers={"X-Request-Id": rid, "X-Platform-Identity": "garbage"})
        b = self.envelope(r, rid, 401, "assertion_invalid")
        self.assertNotIn("garbage", r.text)
        old = h.sign(self.priv, h.claims(rid, now=time.time() - 100))
        r = self.client.get("/m/ops/monitor", headers={"X-Request-Id": rid, "X-Platform-Identity": old})
        self.envelope(r, rid, 401, "assertion_expired")

    def test_a_request_without_an_id_gets_one_and_the_assertion_cannot_match_it(self):
        r = self.client.get("/m/ops/monitor", headers={"X-Platform-Identity": h.sign(self.priv, h.claims())})
        self.assertEqual(r.status_code, 401)
        self.assertRegex(r.headers["x-request-id"], r"^[A-Za-z0-9-]{8,64}$")
        self.assertEqual(r.json()["rid"], r.headers["x-request-id"])

    def test_invalid_request_id_is_replaced_in_the_response(self):
        r = self.client.get("/m/ops/monitor", headers={"X-Request-Id": "bad id with spaces"})
        self.assertEqual(r.status_code, 401)
        self.assertNotEqual(r.headers["x-request-id"], "bad id with spaces")

    def test_role_matrix(self):
        cases = [("GET", "/m/ops/monitor", {"expert": 403, "admin": 200, "superadmin": 200}),
                 ("POST", "/m/ops/promote", {"expert": 403, "admin": 403, "superadmin": 200}),
                 ("GET", "/m/glossary", {"expert": 200, "admin": 200, "superadmin": 200})]
        for method, path, want in cases:
            for role, status in want.items():
                r, rid = self.call(method, path, role)
                self.assertEqual(r.status_code, status, f"{method} {path} as {role}: {r.text}")
                if status == 403:
                    b = self.envelope(r, rid, 403, "forbidden_role")
                    self.assertIn(f"You are {role}", b["message"])

    def test_unlisted_route_fails_closed(self):
        r, rid = self.call("GET", "/m/unknown", "superadmin")
        self.envelope(r, rid, 403, "forbidden_role")

    def test_cookies_and_authorization_never_reach_the_handler(self):
        r, _ = self.call("GET", "/m/ops/monitor", "admin", headers={"Cookie": "vc_session_stage=abc; vc_session=def", "Authorization": "Bearer x.y.z",
                                                                  "X-Service-Token": "tok"})
        self.assertEqual(r.status_code, 200)
        b = r.json()
        self.assertIsNone(b["cookie"])
        self.assertIsNone(b["authorization"])
        self.assertIsNone(b["service_token"])
        self.assertEqual((b["user"], b["role"]), ("7", "admin"))

    def test_a_bearer_or_cookie_is_not_an_identity(self):
        rid = h.new_rid()
        r = self.client.get("/m/ops/monitor", headers={"X-Request-Id": rid, "Authorization": "Bearer " + h.sign(self.priv, h.claims(rid)),
                                                       "Cookie": "X-Platform-Identity=" + h.sign(self.priv, h.claims(rid))})
        self.envelope(r, rid, 401, "assertion_missing")

    def test_two_identity_headers_are_refused(self):
        rid = h.new_rid()
        t = h.sign(self.priv, h.claims(rid))
        r = self.client.get("/m/ops/monitor", headers=[("X-Request-Id", rid), ("X-Platform-Identity", t), ("X-Platform-Identity", t)])
        self.envelope(r, rid, 401, "assertion_invalid")

    def test_rotation_both_kids_work(self):
        priv2, entry2 = h.make_keypair("vin-nest-202611")
        identity.KEYRING.keys = keyset(self.entry, entry2)
        for p, kid in ((self.priv, KID), (priv2, "vin-nest-202611")):
            rid = h.new_rid()
            r = self.client.get("/m/glossary", headers={"X-Request-Id": rid, "X-Platform-Identity": h.sign(p, h.claims(rid, kid=kid), kid=kid)})
            self.assertEqual(r.status_code, 200)
        identity.KEYRING.keys = keyset(entry2)                    # the old key removed: its assertions are dead
        rid = h.new_rid()
        r = self.client.get("/m/glossary", headers={"X-Request-Id": rid, "X-Platform-Identity": h.sign(self.priv, h.claims(rid))})
        self.assertEqual(r.status_code, 401)

    def test_not_ready_is_503_after_the_assertion_not_before(self):
        rid = h.new_rid()
        r = self.client.get("/m/lab/api/meta", headers={"X-Request-Id": rid})
        self.envelope(r, rid, 401, "assertion_missing")           # an unsigned caller learns nothing about readiness
        r, rid = self.call("GET", "/m/lab/api/meta", "expert")
        self.envelope(r, rid, 503, "models_unavailable")
        r, _ = self.call("GET", "/m/glossary", "expert")           # a route that does not need the store still answers
        self.assertEqual(r.status_code, 200)
        hotswap.HOLDER.store = {"manifest": {"asof": "2026-10-12"}}
        try:
            r, _ = self.call("GET", "/m/lab/api/meta", "expert")
            self.assertEqual(r.status_code, 200)
        finally:
            hotswap.HOLDER.store = None

    def test_body_limit(self):
        r, rid = self.call("POST", "/m/ops/jobs", "superadmin", content=b"x" * 2_000_000, headers={"Content-Type": "application/json"})
        self.envelope(r, rid, 413, "payload_too_large")
        r, _ = self.call("POST", "/m/ops/jobs", "superadmin", content=b"x" * 1000, headers={"Content-Type": "application/json"})
        self.assertEqual((r.status_code, r.json()["n"]), (200, 1000))

    def test_unknown_path_is_a_404_envelope(self):
        r, rid = self.call("GET", "/m/nothing/here", "admin")
        self.envelope(r, rid, 404, "not_found")

    def test_one_json_line_per_request_without_secrets(self):
        import io
        import json
        import logging
        from platform_models.server import logging as plog
        buf = io.StringIO()
        handler = logging.StreamHandler(buf)
        handler.setFormatter(plog.JsonFormatter())
        lg = logging.getLogger("platform.models")
        lg.addHandler(handler)
        lg.setLevel(logging.INFO)
        try:
            rid = h.new_rid()
            secret = h.sign(self.priv, h.claims(rid, role="expert"))
            self.client.get("/m/ops/monitor", headers={"X-Request-Id": rid, "X-Platform-Identity": secret, "Cookie": "vc_session_stage=SECRETCOOKIE"})
        finally:
            lg.removeHandler(handler)
        lines = [json.loads(x) for x in buf.getvalue().splitlines() if x.strip()]
        reqs = [x for x in lines if x.get("event") == "request"]
        self.assertEqual(len(reqs), 1, lines)
        r = reqs[0]
        self.assertEqual((r["rid"], r["status"], r["method"], r["route"]), (rid, 403, "GET", "/m/ops/monitor"))
        self.assertEqual((r["user"], r["role"]), ("7", "expert"))
        self.assertIn("ms", r)
        self.assertNotIn(secret, buf.getvalue())
        self.assertNotIn("SECRETCOOKIE", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
