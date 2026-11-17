"""The in-process resolver shim (platform_models.compat). The library asks `estimate._ask_oracle(vin, base)`; the shim answers from the router's own resolver and never
opens a socket. Needs the staged demand-lab library (host)."""
from __future__ import annotations

import unittest
from unittest import mock

from platform_models import compat
from platform_models.server.vin import resolver
from . import helpers as h
from .test_routes import VIN, make_profile


class LogGuardTests(unittest.TestCase):
    """app.py logs `plog.event("compat_installed", module=...)` after install(); `module` is a LogRecord attribute and the standard library refuses it."""

    def setUp(self):
        import logging
        from platform_models.server import logging as plog
        self.plog, self.saved = plog, plog.event
        self.lg = logging.getLogger("platform.models")
        self.level = self.lg.level
        self.lg.setLevel(logging.INFO)

    def tearDown(self):
        self.plog.event = self.saved
        self.lg.setLevel(self.level)

    def test_install_makes_the_startup_log_line_survive(self):
        raw = getattr(self.plog.event, "__wrapped__", self.plog.event)
        try:
            raw("compat_installed", module="platform_models.compat")
            upstream_fixed = True
        except KeyError:
            upstream_fixed = False
        if upstream_fixed:
            self.skipTest("P2.6 fixed app.py / logging.event: delete compat._tolerate_reserved_log_fields and its call")
        self.assertTrue(compat._tolerate_reserved_log_fields())
        self.assertFalse(compat._tolerate_reserved_log_fields())                 # idempotent
        self.plog.event("compat_installed", module="platform_models.compat")      # must not raise
        self.plog.event("fine", rid="x", route="/m/vin/{vin}")                    # everything else passes through untouched

    def test_the_field_is_renamed_not_dropped(self):
        import logging
        seen = []

        class Grab(logging.Handler):
            def emit(self, record):
                seen.append(record.__dict__)
        g = Grab()
        self.lg.addHandler(g)
        try:
            compat._tolerate_reserved_log_fields()
            self.plog.event("compat_installed", module="platform_models.compat", process="p")
        finally:
            self.lg.removeHandler(g)
        self.assertEqual((seen[0]["field_module"], seen[0]["field_process"], seen[0]["event"]), ("platform_models.compat", "p", "compat_installed"))


class ShimTests(unittest.TestCase):
    def setUp(self):
        from demandlab.vinprice import estimate
        self.estimate = estimate
        self.orig = estimate._ask_oracle
        compat._INSTALLED = False

    def tearDown(self):
        self.estimate._ask_oracle = self.orig
        compat._INSTALLED = False

    def test_install_is_idempotent_and_replaces_the_one_name(self):
        self.assertTrue(compat.install())
        self.assertIs(self.estimate._ask_oracle, compat._ask_in_process)
        self.assertFalse(compat.install())
        self.assertTrue(compat.installed())

    def test_the_answer_has_the_shape_the_library_reads(self):
        with mock.patch.object(resolver, "resolve", return_value=make_profile()):
            ans, err = compat._ask_in_process(VIN, "http://127.0.0.1:9")
        self.assertIsNone(err)
        self.assertEqual(sorted(ans), ["profile"])
        self.assertEqual((ans["profile"]["vin"], ans["profile"]["make"]), (VIN, "TOYOTA"))
        self.assertIn("fields", ans["profile"])
        with mock.patch.object(resolver, "resolve", return_value=None):
            self.assertEqual(compat._ask_in_process(VIN, None), (None, "not_found"))
        with mock.patch.object(resolver, "resolve", side_effect=RuntimeError("boom")):
            ans, err = compat._ask_in_process(VIN, None)
        self.assertEqual((ans, err.startswith("RuntimeError")), (None, True))

    def test_the_library_resolves_a_vin_without_any_network(self):
        compat.install()
        def no_network(*a, **k):
            raise AssertionError("a request left the process")
        with mock.patch.object(resolver, "resolve", return_value=make_profile()), mock.patch("urllib.request.urlopen", side_effect=no_network), \
                mock.patch("socket.create_connection", side_effect=no_network):
            car = self.estimate.resolve(VIN, {})
        res = car["resolution"]
        self.assertEqual((res["found"], res["resolved_by"], res["is_car"], res["refused"]), (True, "vin-oracle", True, None))
        self.assertEqual(res["notes"], [])
        self.assertEqual((car["make"], car["year"], car["mileage_km"]), ("TOYOTA", 2014, round(121375 * 1.609344)))
        self.assertEqual(car["current_bid"], 1900.0)                    # the lab's routes keep the Oracle's profile, bid and all, until P3.1

    def test_a_vin_vin_central_does_not_have_says_so_in_the_librarys_words(self):
        compat.install()
        with mock.patch.object(resolver, "resolve", return_value=None), mock.patch("urllib.request.urlopen", side_effect=AssertionError("no network")):
            car = self.estimate.resolve("ABCDEF1234567890X", {})
        self.assertFalse(car["resolution"]["found"])
        self.assertTrue(any("is not in vin-central" in n for n in car["resolution"]["notes"]), car["resolution"]["notes"])

    def test_a_database_failure_sends_the_library_to_its_frozen_snapshot_not_to_a_500(self):
        compat.install()
        with mock.patch.object(resolver, "resolve", side_effect=OSError("down")), mock.patch("urllib.request.urlopen", side_effect=AssertionError("no network")):
            car = self.estimate.resolve("ABCDEF1234567890X", {})
        self.assertFalse(car["resolution"]["found"])
        self.assertTrue(any("could not be reached" in n for n in car["resolution"]["notes"]), car["resolution"]["notes"])

    def test_the_library_module_file_is_not_touched(self):
        import hashlib
        import inspect
        src = inspect.getsourcefile(self.estimate)
        before = hashlib.sha256(open(src, "rb").read()).hexdigest()
        compat.install()
        self.assertEqual(hashlib.sha256(open(src, "rb").read()).hexdigest(), before)


if __name__ == "__main__":
    unittest.main()
