import logging
import threading
import unittest

from ..backend import BackendClient, BackendError
from ..worker import Worker
from .fakegateway import FakeGateway
from .helpers import NO_VPN, WITH_VPN, make_settings, quiet

quiet()


def run_all(worker: Worker, max_polls: int = 12) -> int:
    """Poll until the queue gives nothing twice in a row. Returns the number of jobs processed."""
    done = idle = 0
    for _ in range(max_polls):
        if worker.process_one():
            done += 1
            idle = 0
        else:
            idle += 1
            if idle >= 2:
                break
    return done


class CapabilityFilter(unittest.TestCase):
    def setUp(self):
        self.gw = FakeGateway().start()
        self.addCleanup(self.gw.stop)

    def test_worker_without_office_vpn_never_claims_an_autohelperbot_job(self):
        ahb = self.gw.add_job("autohelperbot", {"vin": "1N4AL3AP8EN388880"})   # the OLDEST job: it would win a plain FIFO
        a = self.gw.add_job("myauto")
        b = self.gw.add_job("copart")
        w = Worker(make_settings(self.gw.url, worker_id="host-1", capabilities=NO_VPN))
        self.assertEqual(run_all(w), 2)
        self.assertEqual((self.gw.status(a), self.gw.status(b)), ("success", "success"))
        self.assertEqual((self.gw.status(ahb), self.gw.jobs[ahb]["attempts"]), ("pending", 0))
        # every claim this worker made advertised no office-vpn, and none of them returned the AHB job
        for c in self.gw.claims:
            self.assertNotIn("office-vpn", c["capabilities"])
            self.assertNotEqual(c["job"], ahb)
        self.assertGreaterEqual(len(self.gw.claims), 3)       # it did poll repeatedly (2 jobs + empty polls)

    def test_worker_with_office_vpn_takes_the_autohelperbot_job(self):
        ahb = self.gw.add_job("autohelperbot", {"vin": "1N4AL3AP8EN388880"})
        w = Worker(make_settings(self.gw.url, worker_id="office-1", capabilities=WITH_VPN))
        self.assertEqual(run_all(w), 1)
        self.assertEqual(self.gw.status(ahb), "success")
        self.assertEqual(self.gw.jobs[ahb]["worker"], "office-1")

    def test_two_workers_split_the_queue_by_capability(self):
        ahb = self.gw.add_job("autohelperbot", {"vin": "V"})
        m = self.gw.add_job("myauto")
        host = Worker(make_settings(self.gw.url, worker_id="host-1", capabilities=NO_VPN))
        office = Worker(make_settings(self.gw.url, worker_id="office-1", capabilities=WITH_VPN))
        self.assertEqual(run_all(host), 1)
        self.assertEqual(self.gw.status(ahb), "pending")
        self.assertEqual(run_all(office), 1)
        self.assertEqual((self.gw.jobs[ahb]["worker"], self.gw.jobs[m]["worker"]), ("office-1", "host-1"))

    def test_a_worker_restricted_to_one_source_ignores_the_others(self):
        self.gw.add_job("copart")
        m = self.gw.add_job("myauto")
        w = Worker(make_settings(self.gw.url, capabilities=("scrape.myauto",)))
        self.assertEqual(run_all(w), 1)
        self.assertEqual(self.gw.jobs[m]["worker"], "test-worker")
        self.assertEqual(self.gw.status(1), "pending")


class RefusesWhatItCannotDo(unittest.TestCase):
    """Defence in depth: even a backend that ignores capabilities cannot make the worker run the job."""

    def test_unfiltered_backend_with_leases_job_is_handed_back_unrun(self):
        gw = FakeGateway(enforce_capabilities=False).start()
        self.addCleanup(gw.stop)
        ahb = gw.add_job("autohelperbot", {"vin": "V"})
        w = Worker(make_settings(gw.url, capabilities=NO_VPN))
        self.assertFalse(w.process_one())                       # not "processed": the loop sleeps before polling again
        self.assertEqual(gw.status(ahb), "pending")             # released
        self.assertEqual(gw.requests_to("/release")[-1]["body"]["reason"], "worker lacks office-vpn, scrape.autohelperbot")
        self.assertEqual(gw.requests_to("/running"), [])
        self.assertEqual(gw.requests_to("/complete"), [])

    def test_unfiltered_legacy_backend_job_is_never_started_or_completed(self):
        gw = FakeGateway(enforce_capabilities=False, leases=False).start()
        self.addCleanup(gw.stop)
        ahb = gw.add_job("autohelperbot", {"vin": "V"})
        w = Worker(make_settings(gw.url, capabilities=NO_VPN))
        self.assertFalse(w.process_one())
        self.assertEqual(gw.requests_to("/running"), [])
        self.assertEqual(gw.requests_to("/complete"), [])
        self.assertEqual(gw.status(ahb), "claimed")             # nothing in the old backend can take it back; logged loudly

    def test_job_that_omits_capabilities_still_needs_office_vpn_for_autohelperbot(self):
        gw = FakeGateway(enforce_capabilities=False).start()
        self.addCleanup(gw.stop)
        ahb = gw.add_job("autohelperbot", {"vin": "V"}, capabilities=[])
        self.assertFalse(Worker(make_settings(gw.url, capabilities=NO_VPN)).process_one())
        self.assertEqual(gw.requests_to("/running"), [])
        self.assertEqual(gw.status(ahb), "pending")


class Lease(unittest.TestCase):
    def setUp(self):
        self.gw = FakeGateway().start()
        self.addCleanup(self.gw.stop)

    def test_heartbeats_flow_while_the_handler_runs_then_the_job_completes_once(self):
        jid = self.gw.add_job("myauto")
        w = Worker(make_settings(self.gw.url, dry_run_seconds=0.9, heartbeat_seconds=0.1))
        self.assertTrue(w.process_one())
        self.assertGreaterEqual(self.gw.jobs[jid]["heartbeats"], 3)
        self.assertEqual(self.gw.status(jid), "success")
        self.assertEqual(len(self.gw.requests_to("/complete")), 1)
        beat = self.gw.requests_to("/heartbeat")[0]["body"]
        self.assertEqual(beat["workerId"], "test-worker")
        self.assertEqual(beat["extendSeconds"], 60)

    def test_lease_lost_mid_run_discards_the_result(self):
        jid = self.gw.add_job("copart")
        w = Worker(make_settings(self.gw.url, dry_run_seconds=0.9, heartbeat_seconds=0.1))
        threading.Timer(0.35, self.gw.steal, args=(jid,)).start()
        self.assertTrue(w.process_one())
        self.assertEqual(self.gw.requests_to("/complete"), [])      # the worker that lost the lease reports nothing
        self.assertEqual(self.gw.status(jid), "running")            # still the new holder's

    def test_cancel_mid_run_reports_a_failure_and_no_payload(self):
        jid = self.gw.add_job("iaai")
        w = Worker(make_settings(self.gw.url, dry_run_seconds=0.9, heartbeat_seconds=0.1))
        threading.Timer(0.35, self.gw.cancel, args=(jid,)).start()
        self.assertTrue(w.process_one())
        done = self.gw.requests_to("/complete")
        self.assertEqual(len(done), 1)
        self.assertFalse(done[0]["body"]["ok"])
        self.assertIn("cancelled", done[0]["body"]["message"])
        self.assertIsNone(done[0]["body"]["payload"])

    def test_backend_without_leases_still_works_without_heartbeats(self):
        gw = FakeGateway(leases=False).start()
        self.addCleanup(gw.stop)
        jid = gw.add_job("myauto")
        w = Worker(make_settings(gw.url, dry_run_seconds=0.3, heartbeat_seconds=0.05))
        self.assertTrue(w.process_one())
        self.assertEqual(gw.status(jid), "success")
        self.assertEqual(gw.requests_to("/heartbeat"), [])

    def test_a_backend_that_forgets_the_heartbeat_route_stops_the_keeper_not_the_job(self):
        gw = FakeGateway().start()
        self.addCleanup(gw.stop)
        jid = gw.add_job("myauto")
        orig = gw._job_verb

        def no_heartbeat(j, verb, body):
            if verb == "heartbeat":
                return 404, {"statusCode": 404, "message": "Cannot POST"}
            return orig(j, verb, body)

        gw._job_verb = no_heartbeat
        w = Worker(make_settings(gw.url, dry_run_seconds=0.5, heartbeat_seconds=0.05))
        self.assertTrue(w.process_one())
        self.assertEqual(len(gw.requests_to("/heartbeat")), 1)       # tried once, learned, stopped
        self.assertEqual(gw.status(jid), "success")

    def test_transient_heartbeat_failures_do_not_lose_the_lease(self):
        gw = FakeGateway().start()
        self.addCleanup(gw.stop)
        jid = gw.add_job("myauto")
        orig = gw._job_verb
        calls = {"n": 0}

        def flaky(j, verb, body):
            if verb == "heartbeat":
                calls["n"] += 1
                if calls["n"] <= 2:
                    return 503, {"statusCode": 503, "code": "busy", "message": "try later"}
            return orig(j, verb, body)

        gw._job_verb = flaky
        w = Worker(make_settings(gw.url, dry_run_seconds=0.7, heartbeat_seconds=0.1))
        self.assertTrue(w.process_one())
        self.assertGreaterEqual(calls["n"], 3)                       # kept trying after the two 503s
        self.assertEqual(gw.status(jid), "success")

    def test_an_expired_lease_is_taken_over_and_the_first_worker_cannot_complete(self):
        jid = self.gw.add_job("myauto")
        c1 = BackendClient(make_settings(self.gw.url, worker_id="w1"))
        job1 = c1.claim("w1", NO_VPN, 60)
        self.gw.expire(jid)                                          # w1 stopped heartbeating
        w2 = Worker(make_settings(self.gw.url, worker_id="w2"))
        self.assertTrue(w2.process_one())                            # takes the job over, attempts = 2
        self.assertEqual(self.gw.jobs[jid]["attempts"], 2)
        self.assertEqual(self.gw.status(jid), "success")
        with self.assertRaises(BackendError) as cm:                  # the late w1 is refused
            c1.complete(jid, "w1", True, "ok", None, None, "myauto", job1["leaseToken"])
        self.assertTrue(cm.exception.lease_lost)


class Reporting(unittest.TestCase):
    def setUp(self):
        self.gw = FakeGateway().start()
        self.addCleanup(self.gw.stop)

    def test_dry_run_scrapes_nothing_and_sends_no_payload(self):
        jid = self.gw.add_job("copart")
        self.assertTrue(Worker(make_settings(self.gw.url)).process_one())
        body = self.gw.requests_to("/complete")[0]["body"]
        self.assertTrue(body["ok"])
        self.assertTrue(body["result"]["dryRun"])
        self.assertIsNone(body["payload"])
        self.assertIn("dry run", body["message"])
        self.assertEqual(self.gw.status(jid), "success")

    def test_unknown_source_fails_the_job_and_says_why(self):
        jid = self.gw.add_job("carfax", capabilities=["scrape.carfax"])
        w = Worker(make_settings(self.gw.url, capabilities=("scrape.carfax",)))
        self.assertTrue(w.process_one())
        self.assertEqual(self.gw.status(jid), "error")
        self.assertIn("no handler", self.gw.jobs[jid]["message"])

    def test_the_credential_never_appears_in_logs(self):
        records = []

        class Grab(logging.Handler):
            def emit(self, record):
                records.append(record.getMessage())

        h = Grab()
        root = logging.getLogger("vinworker")
        old = root.level
        root.setLevel(logging.DEBUG)
        root.addHandler(h)
        try:
            self.gw.add_job("myauto")
            Worker(make_settings(self.gw.url, service_token="service-token")).process_one()
            bad = Worker(make_settings(self.gw.url, service_token="wrong-secret-xyz"))
            with self.assertRaises(Exception):
                bad.process_one()
        finally:
            root.removeHandler(h)
            root.setLevel(old)
        joined = "\n".join(records)
        self.assertTrue(records)
        self.assertNotIn("service-token", joined)
        self.assertNotIn("wrong-secret-xyz", joined)


if __name__ == "__main__":
    unittest.main()
