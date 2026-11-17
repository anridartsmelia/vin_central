"""The legacy monitor and outcomes pages are rewritten for the gateway ("Ops pages").

Needs the staged library (the pages are strings inside demandlab.monitor and demandlab.outcomes_page). The browser half of the check, loading the
rewritten pages in headless chromium and following every fetch, is tests/server/ops_pages.mjs (run by tools/ci/P2.6.sh).
"""
from __future__ import annotations

import re
import unittest

from platform_models.server import ops


def library_pages():
    from demandlab import monitor
    return {"monitor": monitor.index(), "outcomes": monitor.outcomes_index()}


FETCH_URL = re.compile(r"""(?:fetch|getJSON)\(\s*(['"`])([^'"`]+)\1""")


class RewriteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = library_pages()
        cls.out = {k: ops.rewrite_page(v, k) for k, v in cls.raw.items()}

    def test_the_library_pages_still_have_the_urls_this_module_rewrites(self):
        # the root-relative calls that justify the rewrite exist in the library text (if a library change removes them, this says so first)
        self.assertIn("fetch('/api/overview'", self.raw["monitor"])
        for needle in ("getJSON('/api/outcomes/tags')", "getJSON('/api/policy')", "getJSON('/api/outcomes?tag='"):
            self.assertIn(needle, self.raw["outcomes"])
        for page in self.raw.values():
            self.assertIn("http://localhost:5173/", page)

    def test_every_fetch_goes_through_the_ops_routes(self):
        want = {"monitor": {"/api/m/ops/monitor"}, "outcomes": {"/api/m/ops/outcomes/tags", "/api/m/ops/policy", "/api/m/ops/outcomes?tag="}}
        for k, html in self.out.items():
            urls = {m.group(2) for m in FETCH_URL.finditer(html)}
            self.assertEqual(urls, want[k], k)
            for u in urls:
                self.assertTrue(u.startswith("/api/m/ops/"), u)

    def test_no_root_relative_api_call_and_no_old_port_is_left(self):
        for k, html in self.out.items():
            self.assertNotRegex(html, r"""(?:fetch|getJSON)\(\s*['"`]/(?!api/m/ops/)""", k)
            self.assertNotIn("5173", html, k)
            self.assertNotIn("localhost", html, k)

    def test_base_tag_and_nav_links(self):
        for k, html in self.out.items():
            self.assertEqual(html.count('<base href="/api/m/ops/legacy/">'), 1, k)
            self.assertIn('href="/api/m/ops/legacy/"', html, k)
            self.assertIn('href="/api/m/ops/legacy/outcomes"', html, k)
            self.assertNotIn('href="/"', html, k)
            self.assertNotIn('href="/outcomes"', html, k)
            self.assertLess(html.index("<base"), html.index("<script"), "the base tag must precede every script")

    def test_demand_lab_link_opens_the_market_page_in_the_top_window(self):
        for k, html in self.out.items():
            self.assertIn('<a id="dl" href="/#/market" target="_top">Market</a>', html, k)
            self.assertNotIn("getElementById('dl').href", html, k)

    def test_history_replace_state_keeps_the_outcomes_page_on_its_own_path(self):
        self.assertIn("history.replaceState(null,'','/api/m/ops/legacy/outcomes?tag='", self.out["outcomes"])

    def test_only_those_substitutions_changed_the_page(self):
        # everything else (all the page's own code and styles) is byte for byte the library's: compare after undoing the recorded substitutions
        for k in self.raw:
            back = self.out[k]
            for old, new, _ in ops._COMMON + ops._PAGES[k]:
                back = back.replace(new, old) if new else back
            # the removed <script> cannot be restored by reversing an empty replacement: compare the rest
            stripped = self.raw[k].replace(ops._COMMON[1][0], "")
            self.assertEqual(back, stripped, k)

    def test_a_missing_target_or_a_leftover_url_raises(self):
        with self.assertRaises(ops.RewriteError):
            ops.rewrite_page("<html><head><meta charset=\"utf-8\"></head><body>nothing to rewrite</body></html>", "monitor")
        with self.assertRaises(ops.RewriteError):
            ops.rewrite_page(self.raw["monitor"] + "<script>fetch('/api/other')</script>", "monitor")
        with self.assertRaises(ops.RewriteError):
            ops.rewrite_page(self.raw["monitor"].replace("fetch('/api/overview'", "fetch('/x'"), "monitor")

    def test_rewrite_is_deterministic(self):
        self.assertEqual(ops.rewrite_page(self.raw["monitor"], "monitor"), self.out["monitor"])

    def test_the_response_carries_a_frame_policy_and_no_caching(self):
        r = ops._page("monitor", self.raw["monitor"])
        self.assertEqual(r.headers["cache-control"], "no-store")
        self.assertIn("frame-ancestors 'self'", r.headers["content-security-policy"])
        self.assertIn("default-src 'none'", r.headers["content-security-policy"])
        self.assertEqual(r.headers["x-frame-options"], "SAMEORIGIN")
        self.assertTrue(r.headers["content-type"].startswith("text/html"))

    def test_script_src_names_the_inline_script_hashes_not_unsafe_inline(self):
        # final polish 2026-10-21 (item 6): the pages have one inline script each and no inline handlers, so a hash replaces 'unsafe-inline'
        import base64
        import hashlib
        for k in ("monitor", "outcomes"):
            r = ops._page(k, self.raw[k])
            csp = r.headers["content-security-policy"]
            script_src = [d for d in csp.split(";") if d.strip().startswith("script-src")][0]
            self.assertNotIn("unsafe-inline", script_src, k)
            bodies = re.findall(r"<script\b[^>]*>(.*?)</script>", self.out[k], re.S)
            self.assertTrue(bodies, k)
            for b in bodies:
                h = base64.b64encode(hashlib.sha256(b.encode("utf-8")).digest()).decode()
                self.assertIn(f"'sha256-{h}'", script_src, k)
            self.assertIn("style-src 'unsafe-inline'", csp)          # style="..." attributes need it

    def test_csp_falls_back_when_a_hash_cannot_cover_the_page(self):
        self.assertEqual(ops.csp_for('<button onclick="x()">x</button><script>1</script>'), ops.CSP)
        self.assertIn("script-src 'none'", ops.csp_for("<p>no script</p>"))
        self.assertNotIn("unsafe-inline';", ops.csp_for("<script src='/a.js'></script><script>a()</script>").split("style-src")[0])


if __name__ == "__main__":
    unittest.main()
