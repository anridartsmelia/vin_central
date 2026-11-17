"""The Python policy table says what docs/contracts/route-policy.json says (defence in depth must not drift from the gateway table)."""
from __future__ import annotations

import json
import unittest

from platform_models.server import identity, legacy_mount
from . import helpers as h

POLICY_JSON = h.REPO / "docs" / "contracts" / "route-policy.json"


@unittest.skipUnless(POLICY_JSON.exists(), "docs/contracts is not in this release")
class PolicyEqualsContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = json.loads(POLICY_JSON.read_text())
        cls.rows = {r["id"]: r for r in cls.doc["gateway"]}

    def test_same_ids(self):
        self.assertEqual({p.id for p in identity.POLICY}, set(self.rows))

    def test_every_row_equal(self):
        sets = {k: frozenset(v) for k, v in self.doc["role_sets"].items()}
        for p in identity.POLICY:
            r = self.rows[p.id]
            with self.subTest(route=p.id):
                self.assertEqual(p.method, r["method"])
                self.assertEqual(p.path, r["path"])
                self.assertEqual(p.roles, sets[r["roles"]])
                self.assertEqual(p.scope, r["scope"])
                self.assertEqual(p.cls, r["class"])
                self.assertEqual(p.answer, r["answer"])
                self.assertEqual(p.as_of, r.get("as_of", "none"))
                self.assertEqual(p.as_of_default, r.get("as_of_default", ""))

    def test_the_scope_is_one_the_role_holds(self):
        for p in identity.POLICY:
            for role in p.roles:
                self.assertIn(p.scope, identity.ROLE_SCOPES[role], p.id)

    def test_role_sets_and_scope_sets_equal_the_contract(self):
        self.assertEqual({k: sorted(v) for k, v in identity.ROLE_SETS.items()}, {k: sorted(v) for k, v in self.doc["role_sets"].items()})
        for role, scopes in {"expert": ["models:read", "vin:read"], "admin": ["models:read", "ops:read", "vin:read"],
                             "superadmin": ["models:read", "ops:read", "ops:run", "vin:read"]}.items():
            self.assertEqual(sorted(identity.ROLE_SCOPES[role]), scopes)

    def test_class_defaults(self):
        from platform_models.server import limits
        want = {k: v["semaphore"] for k, v in self.doc["defaults"]["classes"].items()}
        self.assertEqual(limits.DEFAULTS, want)

    def test_not_exposed_routes_are_exactly_the_ones_not_mounted(self):
        ne = {r["legacy"] for r in self.doc["not_exposed"] if r["path"].startswith("/m/lab/")}
        self.assertEqual(ne, set(legacy_mount.DENY), "legacy_mount.DENY must be the lab part of route-policy.json not_exposed")

    def test_the_26_lab_routes(self):
        self.assertEqual(len([p for p in identity.POLICY if p.id.startswith("lab.")]), 26)


class PathMapping(unittest.TestCase):
    def test_public_path(self):
        self.assertEqual(identity.public_path("/m/lab/api/meta"), "/m/lab/meta")
        self.assertEqual(identity.public_path("/m/lab/api/vinprice/estimate"), "/m/lab/vinprice/estimate")
        self.assertEqual(identity.public_path("/m/models/{card_id}"), "/m/models/{card_id}")
        self.assertEqual(identity.public_path("/m/ops/legacy/"), "/m/ops/legacy/")

    def test_policy_for(self):
        self.assertEqual(identity.policy_for("GET", "/m/lab/api/price/units").id, "lab.price_units")
        self.assertEqual(identity.policy_for("get", "/m/models/{card_id}").id, "models.card")
        self.assertEqual(identity.policy_for("GET", "/m/ops/legacy").id, "ops.legacy_monitor")
        # by the real request path: path parameters match one segment
        self.assertEqual(identity.policy_for("GET", "/m/models/resale.blend").id, "models.card")
        self.assertEqual(identity.policy_for("GET", "/m/vin/4T1BF1FK2EU336816").id, "vin.answer")
        self.assertEqual(identity.policy_for("GET", "/m/vin/4T1BF1FK2EU336816/profile").id, "vin.profile")
        self.assertEqual(identity.policy_for("GET", "/m/ops/runs/12").id, "ops.run")
        self.assertIsNone(identity.policy_for("GET", "/m/models/a/b"))
        self.assertIsNone(identity.policy_for("GET", "/m/vin/x/profile/extra"))
        self.assertIsNone(identity.policy_for("POST", "/m/lab/api/meta"))
        self.assertIsNone(identity.policy_for("GET", "/m/lab/meta/extra"))


if __name__ == "__main__":
    unittest.main()
