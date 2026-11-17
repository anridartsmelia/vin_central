"""The real `python -m vinworker` entry point, as a subprocess, with a scrubbed environment."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from .fakegateway import FakeGateway

SCRAPERS = Path(__file__).resolve().parents[2]


def run(args, **env):
    clean = {"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(SCRAPERS), "ENV_FILE": "/nonexistent/vinworker.env",
             "HEARTBEAT_FILE": os.path.join(tempfile.gettempdir(), "vinworker-cli-test-heartbeat"),
             "WORKER_ID": "cli-test",
             # on the stage host every process carries its role marker so the memory guard and the watchdog know it
             "VIN_STAGE": os.environ.get("VIN_STAGE", ""), "VIN_PLATFORM_ROLE": os.environ.get("VIN_PLATFORM_ROLE", "")}
    clean.update(env)
    return subprocess.run([sys.executable, "-m", "vinworker", *args], cwd=str(SCRAPERS), env=clean,
                          capture_output=True, text=True, timeout=90)


class Capabilities(unittest.TestCase):
    def test_default_machine_does_not_advertise_the_office_vpn(self):
        p = run(["capabilities"])
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("scrape.copart,scrape.iaai,scrape.myauto", p.stdout)
        self.assertNotIn("office-vpn", p.stdout)

    def test_office_machine_advertises_it_when_told(self):
        p = run(["capabilities"], OFFICE_VPN="true")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("office-vpn,scrape.autohelperbot", p.stdout)

    def test_autohelperbot_without_the_vpn_flag_refuses_to_start(self):
        p = run(["start", "--once"], SOURCES="autohelperbot", SERVICE_TOKEN="x")
        self.assertEqual(p.returncode, 2)
        self.assertIn("office VPN", p.stderr)

    def test_sources_lists_all_four(self):
        p = run(["sources"])
        self.assertEqual(p.returncode, 0, p.stderr)
        for s in ("myauto", "copart", "iaai", "autohelperbot"):
            self.assertIn(s, p.stdout)


class Start(unittest.TestCase):
    def test_no_credential_is_a_clear_error(self):
        p = run(["start", "--once"], BACKEND_URL="http://127.0.0.1:9")
        self.assertEqual(p.returncode, 1)
        self.assertIn("SERVICE_TOKEN", p.stderr)

    def test_dry_run_refuses_the_live_nest_port(self):
        p = run(["start", "--once", "--dry-run"], BACKEND_URL="http://127.0.0.1:3001", SERVICE_TOKEN="x")
        self.assertEqual(p.returncode, 2)
        self.assertIn("live demo port", p.stderr)

    def test_dry_run_refuses_a_remote_backend(self):
        p = run(["start", "--once"], BACKEND_URL="http://10.36.0.14:3101", SERVICE_TOKEN="x", DRY_RUN="true")
        self.assertEqual(p.returncode, 2)
        self.assertIn("loopback", p.stderr)

    def test_once_in_dry_run_claims_and_completes_and_prints_no_token(self):
        gw = FakeGateway(tokens=("tok-cli-secret-123",)).start()
        self.addCleanup(gw.stop)
        jid = gw.add_job("myauto")
        ahb = gw.add_job("autohelperbot", {"vin": "V"})
        p = run(["start", "--once", "--dry-run"], BACKEND_URL=gw.url, SERVICE_TOKEN="tok-cli-secret-123")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertEqual(gw.status(jid), "success")
        self.assertEqual(gw.status(ahb), "pending")
        self.assertIn("DRY RUN", p.stdout)
        self.assertNotIn("tok-cli-secret-123", p.stdout + p.stderr)


if __name__ == "__main__":
    unittest.main()
