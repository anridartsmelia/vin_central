import os
import unittest
from unittest import mock

from ..config import ConfigError, Settings, check_dry_run_target

# ENV_FILE points at nothing so a developer's real .env (credentials) is never read by a test.
BASE = {"ENV_FILE": "/nonexistent/vinworker.env", "WORKER_ID": "host"}


def load(**env) -> Settings:
    with mock.patch.dict(os.environ, {**BASE, **env}, clear=True):
        return Settings.from_env()


class FromEnv(unittest.TestCase):
    def test_defaults(self):
        cfg = load()
        self.assertEqual(cfg.auth_scheme, "none")
        self.assertEqual(cfg.capabilities, ("scrape.copart", "scrape.iaai", "scrape.myauto"))
        self.assertEqual((cfg.queue, cfg.lease_seconds, cfg.heartbeat_seconds, cfg.dry_run), ("scrape", 900, 60.0, False))

    def test_service_token_wins_over_legacy(self):
        self.assertEqual(load(SERVICE_TOKEN="s", WORKER_TOKEN="w").auth_scheme, "service")
        self.assertEqual(load(WORKER_TOKEN="w").auth_scheme, "legacy")

    def test_office_vpn_flag(self):
        cfg = load(OFFICE_VPN="true")
        self.assertIn("office-vpn", cfg.capabilities)
        self.assertIn("scrape.autohelperbot", cfg.capabilities)
        self.assertNotIn("office-vpn", load(OFFICE_VPN="false").capabilities)
        self.assertNotIn("office-vpn", load(OFFICE_VPN="").capabilities)

    def test_inconsistent_capabilities_refuse_to_load(self):
        with self.assertRaises(ValueError):
            load(SOURCES="autohelperbot")
        with self.assertRaises(ValueError):
            load(CAPABILITIES="scrape.autohelperbot")

    def test_heartbeat_is_kept_well_inside_the_lease(self):
        self.assertEqual(load(HEARTBEAT_SECONDS="9999").heartbeat_seconds, 300.0)        # lease 900 / 3
        self.assertEqual(load(HEARTBEAT_SECONDS="0.001").heartbeat_seconds, 1.0)
        self.assertEqual(load(LEASE_SECONDS="90", HEARTBEAT_SECONDS="60").heartbeat_seconds, 30.0)
        self.assertEqual(load(LEASE_SECONDS="1").lease_seconds, 60)

    def test_non_number_is_a_clear_error(self):
        with self.assertRaises(ConfigError):
            load(LEASE_SECONDS="soon")

    def test_pool_workers_share_capabilities_and_get_distinct_ids(self):
        cfg = load(WORKERS="3", OFFICE_VPN="true")
        ids = {cfg.for_worker(i).worker_id for i in (1, 2, 3)}
        self.assertEqual(ids, {"host-1", "host-2", "host-3"})
        self.assertEqual(cfg.for_worker(2).capabilities, cfg.capabilities)
        self.assertEqual(cfg.for_worker(2).service_token, cfg.service_token)


class DryRunGuard(unittest.TestCase):
    def test_loopback_stage_port_is_allowed(self):
        check_dry_run_target("http://127.0.0.1:3101")
        check_dry_run_target("http://localhost:3102/")
        self.assertTrue(load(DRY_RUN="true", BACKEND_URL="http://127.0.0.1:3101").dry_run)

    def test_live_port_is_refused(self):
        for url in ("http://127.0.0.1:3001", "http://localhost:3001", "http://127.0.0.1:8110"):
            with self.assertRaises(ConfigError, msg=url):
                check_dry_run_target(url)
        with self.assertRaises(ConfigError):
            load(DRY_RUN="true", BACKEND_URL="http://127.0.0.1:3001")

    def test_default_backend_url_is_the_live_port_so_dry_run_needs_an_explicit_stage_url(self):
        with self.assertRaises(ConfigError):
            load(DRY_RUN="true")          # BACKEND_URL unset -> http://localhost:3001

    def test_non_loopback_is_refused(self):
        for url in ("http://10.36.0.14:3101", "https://api.example.com", "http://0.0.0.0:3101"):
            with self.assertRaises(ConfigError, msg=url):
                check_dry_run_target(url)


if __name__ == "__main__":
    unittest.main()
