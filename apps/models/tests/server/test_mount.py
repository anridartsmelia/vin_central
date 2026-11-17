"""The demand-lab routes are mounted UNCHANGED from the STAGED library copy (needs the staged lab on PYTHONPATH; builds no store).

What "unchanged" means here and is checked: every mounted route's endpoint is the very function object the library registered (no wrapper, no copy),
the library is imported from <platform>/releases/<label>/lab (never the live mirror), the source files of the handlers hash to what P1.4 recorded in
SOURCE.sha256, the published routes equal the 26 lab.* entries of the policy, and the five routes that are not mounted are exactly the documented ones.
"""
from __future__ import annotations

import hashlib
import inspect
import os
import unittest
from pathlib import Path

from platform_models import startup_assert
from platform_models.server import identity, legacy_mount


class MountTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ["VINPRICE_WARM"] = "0"
        from demandlab import api
        cls.api = api
        cls.mount = legacy_mount.build()

    def test_the_library_is_the_staged_copy(self):
        rel, _ = startup_assert.roots()
        lib = os.path.realpath(self.api.__file__)
        self.assertTrue(lib.startswith(rel + os.sep), lib)
        for live in startup_assert.live_trees():
            self.assertFalse(lib.startswith(live + os.sep), lib)

    def test_endpoints_are_the_libraries_own_function_objects(self):
        by_path = {r.path: r for r in self.api.app.router.routes if hasattr(r, "endpoint")}
        for p in self.mount.mounted:
            lib_route = by_path[p]
            mounted = next(r for r in self.mount.router.routes if r.path == p)
            self.assertIs(mounted, lib_route, p)                     # the route object itself, not a copy
            self.assertIs(mounted.endpoint, lib_route.endpoint, p)
            self.assertEqual(inspect.getmodule(mounted.endpoint).__name__, "demandlab.api", p)

    def test_the_handler_source_is_what_p14_recorded(self):
        src = Path(self.api.__file__).resolve()
        recorded = src.parents[2] / "SOURCE.sha256"          # <release>/lab/SOURCE.sha256 (api.py is <release>/lab/backend/demandlab/api.py)
        if not recorded.exists():
            self.skipTest("no SOURCE.sha256 beside the staged copy")
        want = {line.split()[1]: line.split()[0] for line in recorded.read_text().splitlines() if line.strip()}
        got = hashlib.sha256(src.read_bytes()).hexdigest()
        self.assertEqual(got, want["demandlab/api.py"])

    def test_published_routes_equal_the_policy_and_there_are_26(self):
        self.assertEqual(len(self.mount.mounted), 26)
        legacy_mount.check_against_policy(self.mount)          # raises ConfigError on any difference
        self.assertEqual(set(self.mount.alias), {p.path for p in identity.POLICY if p.id.startswith("lab.")})

    def test_every_mounted_path_has_a_policy_entry_by_its_request_path(self):
        for pub, mounted in self.mount.alias.items():
            pol = identity.policy_for("GET", mounted)
            self.assertIsNotNone(pol, mounted)
            self.assertEqual(pol.path, pub)

    def test_what_is_not_mounted_is_exactly_what_the_contract_says(self):
        skipped = dict(self.mount.skipped)
        self.assertEqual({p for p in skipped if p.startswith("/api/")}, set(legacy_mount.DENY))
        self.assertEqual({p for p in skipped if not p.startswith("/api/")}, {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"})
        self.assertEqual(len(self.mount.mounted) + len([p for p in skipped if p.startswith("/api/")]), 31, "26 mounted + 5 denied = the library's 31 routes")

    def test_no_non_api_route_is_included(self):
        from fastapi.routing import APIRoute
        self.assertTrue(all(isinstance(r, APIRoute) for r in self.mount.router.routes))


if __name__ == "__main__":
    unittest.main()
