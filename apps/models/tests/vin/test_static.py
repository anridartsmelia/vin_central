"""Rules that hold for the SOURCE of the router and the shim: no request to an Oracle, only contract views, light import, routes equal to the policy table."""
from __future__ import annotations

import os
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VIN_DIR = ROOT / "platform_models" / "server" / "vin"
COMPAT_DIR = ROOT / "platform_models" / "compat"
FILES = sorted(list(VIN_DIR.glob("*.py")) + list(COMPAT_DIR.glob("*.py")))


class SourceRules(unittest.TestCase):
    def text(self):
        return {f.name: f.read_text() for f in FILES}

    def test_there_are_files_to_check(self):
        self.assertGreaterEqual(len(FILES), 12)

    def test_nothing_here_can_send_a_request_to_an_oracle_or_anywhere(self):
        banned = [r"http://127\.0\.0\.1:8110", r"localhost:8110", r"import urllib\.request", r"from urllib import request", r"urlopen\(", r"import requests", r"import httpx",
                  r"import aiohttp", r"socket\.create_connection", r"import http\.client", r":8110"]
        for name, t in self.text().items():
            for pat in banned:
                self.assertIsNone(re.search(pat, t), f"{name} matches {pat}")

    def test_the_database_is_read_through_contract_views_only(self):
        views = {"v_vehicle_profile_v1", "v_lots", "v_source_trust_v1"}
        seen = set()
        for name, t in self.text().items():
            for m in re.finditer(r"(?:FROM|JOIN)\s+([A-Za-z_][\w.]*)", t):
                tbl = m.group(1)
                if tbl.lower() in ("the", "a", "one", "this", "an", "its", "each", "every", "any", "which", "what"):
                    continue
                if "." in tbl or tbl.startswith("v_"):
                    seen.add(tbl.split(".")[-1])
        self.assertTrue(seen, "no SQL found")
        self.assertLessEqual(seen, views, f"SQL reads something that is not a contract view: {seen - views}")
        for name, t in self.text().items():
            self.assertNotRegex(t, r"(?i)upper\(\s*vin|lower\(\s*vin", name)                    # the primary key is used as it is: `vin = $1`
            for base in ("vehicle_attributes", "copart_lots", "iaai_lots", "public.vehicles", "public.users", "spend_events", "ai_assessments"):
                for line in t.splitlines():
                    if base in line and re.search(r"(?i)\b(from|join|into|update)\b", line) and "docstring" not in line and not line.lstrip().startswith(("#", '"', "*")):
                        self.assertNotRegex(line, rf"(?i)\b(from|join|into|update)\s+{re.escape(base)}", f"{name}: {line.strip()}")

    def test_no_dsn_or_secret_is_ever_printed_or_formatted_into_a_message(self):
        for name, t in self.text().items():
            self.assertNotRegex(t, r"\bprint\(", name)
            for m in re.finditer(r"f\"[^\"]*\{\s*(?:self\.)?dsn\s*[}:!]", t):
                self.fail(f"{name}: a DSN is formatted into a string: {m.group(0)}")
        self.assertEqual([n for n, t in self.text().items() if "DATABASE_URL_MODELS" in t and n not in ("db.py", "__init__.py")], [])

    def test_the_resolver_has_no_blacklist_of_non_cars(self):
        t = (VIN_DIR / "normalize.py").read_text()
        self.assertNotIn("NOT_A_CAR", t.replace("NOT_A_CAR blacklist", ""))
        self.assertIn("CAR_MAKES", t)

    def test_deleted_oracle_parts_are_not_here(self):
        names = {f.name for f in FILES}
        for gone in ("myauto.py", "price_path.py", "match.py", "sources.py", "forecast.py", "prices.py"):
            self.assertNotIn(gone, names)


class LightImport(unittest.TestCase):
    def run_py(self, code):
        env = {"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1", "LANG": "C"}
        return subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, timeout=120)

    def test_importing_the_router_needs_no_library_and_opens_no_connection(self):
        r = self.run_py("import sys, platform_models.server.vin as v\n"
                        "from platform_models.server.vin import db\n"
                        "assert v.router is not None\n"
                        "assert db._POOL is None, 'a pool was created at import'\n"
                        "bad = [m for m in sys.modules if m == 'demandlab' or m.startswith('demandlab.')]\n"
                        "assert not bad, bad\n"
                        "print('light')")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "light"), r.stderr[-800:])

    def test_importing_the_shim_package_needs_no_library(self):
        r = self.run_py("import sys, platform_models.compat as c\n"
                        "bad = [m for m in sys.modules if m == 'demandlab' or m.startswith('demandlab.')]\n"
                        "assert not bad, bad\n"
                        "print('light')")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "light"), r.stderr[-800:])


class RoutesEqualPolicy(unittest.TestCase):
    def test_the_routers_paths_are_exactly_the_policy_tables_vin_entries(self):
        from platform_models.server import identity
        from platform_models.server.vin import router
        served = {(m, "/m/vin" + r.path) for r in router.routes for m in r.methods}
        want = {(p.method, p.path) for p in identity.POLICY if p.id.startswith("vin.")}
        self.assertEqual(served, want)
        for p in identity.POLICY:
            if p.id.startswith("vin."):
                self.assertEqual((p.scope, sorted(p.roles)), ("vin:read", ["admin", "expert", "superadmin"]))
        self.assertEqual({p.id: p.cls for p in identity.POLICY if p.id.startswith("vin.")}, {"vin.answer": "heavy", "vin.profile": "light", "vin.prices": "heavy"})


if __name__ == "__main__":
    unittest.main()
