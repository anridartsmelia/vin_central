import unittest

from ..backend import BackendClient, BackendError
from .fakegateway import FakeGateway
from .helpers import NO_VPN, WITH_VPN, make_settings


class Auth(unittest.TestCase):
    def setUp(self):
        self.gw = FakeGateway(tokens=("tok-A",), legacy_token="old-shared").start()
        self.addCleanup(self.gw.stop)

    def test_service_token_is_the_only_credential_sent(self):
        c = BackendClient(make_settings(self.gw.url, service_token="tok-A", worker_token="old-shared"))
        c.claim("w", NO_VPN, 60)
        c.jobs(1)
        c.known_ids("myauto")
        c.healthy()
        for r in self.gw.log:
            if r["path"].startswith("/api/worker-api"):
                self.assertEqual(r["creds"], ["x-service-token"], r["path"])

    def test_legacy_token_is_used_only_without_a_service_token(self):
        c = BackendClient(make_settings(self.gw.url, service_token="", worker_token="old-shared"))
        c.jobs(1)
        self.assertEqual(self.gw.requests_to("/worker-api/jobs")[-1]["creds"], ["x-worker-token"])

    def test_wrong_token_is_a_401_with_the_platform_code_and_no_token_in_the_message(self):
        c = BackendClient(make_settings(self.gw.url, service_token="tok-WRONG"))
        with self.assertRaises(BackendError) as cm:
            c.jobs(1)
        self.assertEqual((cm.exception.status, cm.exception.code), (401, "service_token_invalid"))
        self.assertNotIn("tok-WRONG", str(cm.exception))


class Calls(unittest.TestCase):
    def setUp(self):
        self.gw = FakeGateway(tokens=("service-token",)).start()
        self.addCleanup(self.gw.stop)
        self.c = BackendClient(make_settings(self.gw.url))

    def test_claim_sends_identity_capabilities_and_lease(self):
        self.assertIsNone(self.c.claim("scrape-1", WITH_VPN, 900, "scrape"))       # empty queue: None
        body = self.gw.requests_to("/worker-api/claim")[-1]["body"]
        self.assertEqual(body["workerId"], "scrape-1")
        self.assertEqual(body["capabilities"], sorted(WITH_VPN))
        self.assertEqual((body["leaseSeconds"], body["queue"]), (900, "scrape"))
        # an idle claim is still recorded by the backend as "this worker is alive with these capabilities"
        self.assertEqual(self.gw.claims[-1], {"worker": "scrape-1", "capabilities": sorted(WITH_VPN), "job": None})

    def test_claim_returns_the_job_with_its_lease(self):
        jid = self.gw.add_job("myauto", {"maxPages": 2})
        job = self.c.claim("w", NO_VPN, 60)
        self.assertEqual((job["id"], job["source"]), (jid, "myauto"))
        self.assertTrue(job["leaseToken"])

    def test_heartbeat_and_complete_carry_the_lease_token(self):
        self.gw.add_job("copart")
        job = self.c.claim("w", NO_VPN, 60)
        self.c.mark_running(job["id"], "w", job["leaseToken"])
        out = self.c.heartbeat(job["id"], "w", job["leaseToken"], 60, {"phase": "running"})
        self.assertTrue(out["ok"])
        self.c.complete(job["id"], "w", True, "ok", {"rows": 1}, None, "copart", job["leaseToken"])
        self.assertEqual(self.gw.status(job["id"]), "success")
        self.assertEqual(self.gw.requests_to("/heartbeat")[-1]["body"]["leaseToken"], job["leaseToken"])
        self.assertEqual(self.gw.requests_to("/complete")[-1]["body"]["leaseToken"], job["leaseToken"])

    def test_a_stale_token_is_lease_lost(self):
        jid = self.gw.add_job("copart")
        job = self.c.claim("w", NO_VPN, 60)
        self.gw.steal(jid)
        with self.assertRaises(BackendError) as cm:
            self.c.heartbeat(jid, "w", job["leaseToken"], 60)
        self.assertTrue(cm.exception.lease_lost)
        self.assertFalse(cm.exception.unsupported)
        with self.assertRaises(BackendError) as cm2:
            self.c.complete(jid, "w", True, "ok", None, None, "copart", job["leaseToken"])
        self.assertTrue(cm2.exception.lease_lost)

    def test_release_gives_the_job_back(self):
        jid = self.gw.add_job("myauto")
        job = self.c.claim("w", NO_VPN, 60)
        self.assertTrue(self.c.release(jid, "w", job["leaseToken"], "worker lacks x"))
        self.assertEqual(self.gw.status(jid), "pending")

    def test_unreachable_backend_is_a_backend_error_without_status(self):
        c = BackendClient(make_settings("http://127.0.0.1:9"))        # discard port: nothing listens
        with self.assertRaises(BackendError) as cm:
            c.claim("w", NO_VPN, 60)
        self.assertIsNone(cm.exception.status)
        self.assertFalse(cm.exception.lease_lost)
        self.assertFalse(cm.exception.unsupported)


class OldBackend(unittest.TestCase):
    def test_missing_routes_are_unsupported_not_lost(self):
        gw = FakeGateway(leases=False, enforce_capabilities=False).start()
        self.addCleanup(gw.stop)
        c = BackendClient(make_settings(gw.url))
        jid = gw.add_job("myauto")
        job = c.claim("w", NO_VPN, 60)
        self.assertNotIn("leaseToken", job)
        with self.assertRaises(BackendError) as cm:
            c.heartbeat(jid, "w", "t", 60)
        self.assertTrue(cm.exception.unsupported)
        self.assertFalse(cm.exception.lease_lost)
        self.assertFalse(c.release(jid, "w", None, "x"))


if __name__ == "__main__":
    unittest.main()
