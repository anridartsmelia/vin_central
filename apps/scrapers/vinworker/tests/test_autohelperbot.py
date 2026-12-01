"""AutoHelperBot: the scraper's three answers (a car page, "no lot was found", anything else) and how the worker reports
each one. A stand-in page plays the site, so no browser, network or account is used; the page texts are the site's own."""
import sys
import types
import unittest
from unittest import mock

from ..handlers import JobOutput, Source
from ..worker import Worker
from .fakegateway import FakeGateway
from .helpers import WITH_VPN, make_settings, quiet

quiet()

# The scraper imports Playwright and python-dotenv at import time. A venv without them still runs these tests: stand-ins
# are installed for the import only (nothing here starts a browser).
_FAKES = {}
try:
    import playwright.sync_api  # noqa: F401
except ImportError:
    pw = types.ModuleType("playwright")
    pws = types.ModuleType("playwright.sync_api")
    pws.sync_playwright = None
    pws.TimeoutError = type("TimeoutError", (Exception,), {})
    pw.sync_api = pws
    _FAKES.update({"playwright": pw, "playwright.sync_api": pws})
try:
    import dotenv  # noqa: F401
except ImportError:
    de = types.ModuleType("dotenv")
    de.load_dotenv = lambda *a, **k: None
    _FAKES["dotenv"] = de

for _k, _v in _FAKES.items():
    sys.modules.setdefault(_k, _v)
import autohelperbot_scraper as ahb  # noqa: E402
from ..handlers import autohelperbot as handler  # noqa: E402
for _k, _v in _FAKES.items():       # the stand-ins leave; the scraper module stays (the handler imports it at run time)
    if sys.modules.get(_k) is _v:
        del sys.modules[_k]

VIN = "5TDAAAB69SS035497"
NO_LOT_TEXT = (
    "Search lots\nVIN or Lot #\nSearch\nSearch for lots is also available by mask VIN numbers\n"
    "Unfortunately, no lot was found in our database by your search criteria.\n"
)


class Clock:
    """time.time() for the scraper: it moves only when the page waits, so the scraper's deadlines pass instantly."""

    def __init__(self):
        self.now = 1_000_000.0

    def time(self):
        return self.now


class Locator:
    def __init__(self, page, sel):
        self.page, self.sel = page, sel

    @property
    def first(self):
        return self

    def is_visible(self):
        return self.sel in self.page.visible

    def inner_text(self):
        return self.page.visible.get(self.sel, "")

    def fill(self, value):
        self.page.filled[self.sel] = value

    def press(self, key):
        if key == "Enter":
            self.page.after_search()

    def click(self):
        self.page.after_submit()


class FakePage:
    """The parts of a Playwright page the scraper uses. `result` says where the VIN search lands:
    'detail', 'not_found', 'not_found_late' (the sentence appears a few seconds after the page), 'list' (an unknown page)."""

    def __init__(self, clock, result="detail", search_box=True):
        self.clock = clock
        self.result = result
        self.url = "about:blank"
        self.body = ""
        self.visible = {"input[name='vin']": ""} if search_box else {}
        self.filled = {}
        self.waits = 0
        self.shots = []

    # navigation and waiting
    def goto(self, url, wait_until=None):
        self.url = url

    def wait_for_timeout(self, ms):
        self.waits += 1
        self.clock.now += ms / 1000
        if self.result == "not_found_late" and self.url.endswith("/car-search") and self.waits >= self._late_at:
            self.body = NO_LOT_TEXT

    def wait_for_load_state(self, state, timeout=None):
        pass

    def locator(self, sel):
        return Locator(self, sel)

    def inner_text(self, sel):
        return self.body

    def evaluate(self, js):
        return {
            "h1": "2025 Toyota Camry", "title": "Toyota Camry", "url": self.url,
            "photos": ["https://saturn.autohelperbot.com/a.jpg", "https://saturn.autohelperbot.com/b.jpg"],
            "tables": [], "reports": {}, "characteristics": {"Odometer": "16,655 mi"}, "auctionLink": None,
            "mainText": "Characteristics\nOdometer\n16,655 mi\n",
        }

    def screenshot(self, path=None, full_page=None):
        self.shots.append(path)

    # what the site does
    def after_search(self):
        if self.result == "detail":
            self.url = f"https://autohelperbot.com/en/car/{VIN.lower()}_123"
            self.body = "Characteristics"
        elif self.result == "not_found":
            self.url = "https://autohelperbot.com/en/car-search"
            self.body = NO_LOT_TEXT
        elif self.result == "not_found_late":
            self.url = "https://autohelperbot.com/en/car-search"
            self.body = "Search lots\nVIN or Lot #\n"
            self._late_at = self.waits + 4
        else:
            self.url = "https://autohelperbot.com/en/car-search"
            self.body = "Search lots\n3 lots\n"

    def after_submit(self):
        pass


class Scraper(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        p = mock.patch.object(ahb, "time", self.clock)
        p.start()
        self.addCleanup(p.stop)
        q = mock.patch.object(ahb, "capture_debug", lambda page, tag: page.shots.append(tag))
        q.start()
        self.addCleanup(q.stop)
        r = mock.patch.object(ahb, "log", lambda msg: None)
        r.start()
        self.addCleanup(r.stop)

    def test_the_site_sentence_means_not_found(self):
        self.assertEqual(ahb.search_outcome("https://autohelperbot.com/en/car-search", NO_LOT_TEXT), "not_found")
        self.assertEqual(ahb.search_outcome(f"https://autohelperbot.com/en/car/{VIN}_1", ""), "detail")
        self.assertEqual(ahb.search_outcome("https://autohelperbot.com/en/car-search", "Search lots\n3 lots"), "unknown")
        self.assertEqual(ahb.search_outcome("https://autohelperbot.com/en/login", ""), "unknown")

    def test_a_car_page_is_scraped(self):
        page = FakePage(self.clock, "detail")
        data = ahb.search_and_scrape(page, VIN)
        self.assertEqual(page.filled["input[name='vin']"], VIN)
        self.assertEqual(data["vin"], VIN)
        self.assertEqual(len(data["photos"]), 2)
        self.assertEqual(data["characteristics"], {"Odometer": "16,655 mi"})

    def test_no_lot_is_an_answer_not_a_fault(self):
        page = FakePage(self.clock, "not_found")
        with self.assertRaises(ahb.LotNotFound) as cm:
            ahb.search_and_scrape(page, VIN)
        self.assertEqual(cm.exception.vin, VIN)
        self.assertTrue(cm.exception.url.endswith("/car-search"))
        self.assertIsInstance(cm.exception, RuntimeError)       # a caller that knows only "it raised" behaves as before
        self.assertEqual(page.shots, [])                         # no debug screenshot: nothing went wrong

    def test_the_sentence_may_render_after_the_page(self):
        page = FakePage(self.clock, "not_found_late")
        with self.assertRaises(ahb.LotNotFound):
            ahb.search_and_scrape(page, VIN)

    def test_any_other_page_stays_an_error(self):
        page = FakePage(self.clock, "list")
        with self.assertRaises(RuntimeError) as cm:
            ahb.search_and_scrape(page, VIN)
        self.assertNotIsInstance(cm.exception, ahb.LotNotFound)
        self.assertIn("did not reach a car detail page", str(cm.exception))
        self.assertEqual(page.shots, ["no_detail"])

    def test_a_missing_search_box_is_an_error(self):
        page = FakePage(self.clock, "detail", search_box=False)
        with self.assertRaises(RuntimeError) as cm:
            ahb.search_and_scrape(page, VIN)
        self.assertNotIsInstance(cm.exception, ahb.LotNotFound)
        self.assertIn("VIN search box", str(cm.exception))

    def test_a_rejected_sign_in_is_an_error(self):
        page = FakePage(self.clock)
        page.visible = {
            "input[name='email']": "", "input[name='password']": "", "button:has-text('Login')": "",
            ".alert-danger": "These credentials do not match our records.",
        }
        page.goto = lambda url, wait_until=None: setattr(page, "url", "https://autohelperbot.com/en/login")
        page.evaluate = lambda js: False
        with self.assertRaises(RuntimeError) as cm:
            ahb.do_login(page, "user@example.com", "x")
        self.assertIn("Login rejected", str(cm.exception))


class FakePlaywright:
    """sync_playwright() for the handler: a context manager whose browser context hands out one FakePage."""

    def __init__(self, page):
        self.page = page
        self.closed = False

    def __call__(self):
        return self

    def __enter__(self):
        outer = self

        class Ctx:
            pages = [outer.page]

            def close(self):
                outer.closed = True

        chromium = types.SimpleNamespace(launch_persistent_context=lambda **kw: Ctx())
        return types.SimpleNamespace(chromium=chromium)

    def __exit__(self, *a):
        return False


class Handler(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        for target, value in (
            (ahb, {"time": self.clock, "log": lambda msg: None, "capture_debug": lambda page, tag: None,
                   "do_login": lambda page, email, password: None}),
        ):
            for name, v in value.items():
                p = mock.patch.object(target, name, v)
                p.start()
                self.addCleanup(p.stop)
        env = mock.patch.dict("os.environ", {"AUTOHELPERBOT_EMAIL": "e@example.com", "AUTOHELPERBOT_PASSWORD": "x"})
        env.start()
        self.addCleanup(env.stop)

    def run_handler(self, result):
        page = FakePage(self.clock, result)
        fake = FakePlaywright(page)
        with mock.patch.dict(sys.modules, _FAKES), mock.patch("playwright.sync_api.sync_playwright", fake):
            out = handler.run({"vin": VIN.lower()}, make_settings("http://unused", dry_run=False))
        self.assertTrue(fake.closed)
        return out

    def test_found_sends_the_page(self):
        out = self.run_handler("detail")
        self.assertEqual(out.result, {"vin": VIN, "found": True, "photos": 2})
        self.assertEqual(out.payload["vin"], VIN)
        self.assertIsNone(out.message)

    def test_not_found_succeeds_with_no_payload(self):
        out = self.run_handler("not_found")
        self.assertFalse(out.result["found"])
        self.assertEqual(out.result["vin"], VIN)
        self.assertIsNone(out.payload)                 # nothing to store: a later search asks again
        self.assertIn("not found", out.message)

    def test_an_unknown_page_fails_the_job(self):
        with self.assertRaises(RuntimeError):
            self.run_handler("list")


class Reported(unittest.TestCase):
    """What reaches the backend for each answer."""

    def setUp(self):
        self.gw = FakeGateway().start()
        self.addCleanup(self.gw.stop)

    def worker_with(self, out_or_error):
        def run(args, cfg):
            if isinstance(out_or_error, Exception):
                raise out_or_error
            return out_or_error

        w = Worker(make_settings(self.gw.url, worker_id="office-1", capabilities=WITH_VPN, dry_run=False))
        w.sources = {"autohelperbot": Source("autohelperbot", "test", run)}
        return w

    def test_not_found_is_a_successful_job_with_its_own_message(self):
        jid = self.gw.add_job("autohelperbot", {"vin": VIN})
        out = JobOutput(result={"vin": VIN, "found": False, "photos": 0}, payload=None, message=handler.NOT_FOUND_MESSAGE)
        self.assertTrue(self.worker_with(out).process_one())
        body = self.gw.requests_to("/complete")[0]["body"]
        self.assertTrue(body["ok"])
        self.assertIsNone(body["payload"])
        self.assertFalse(body["result"]["found"])
        self.assertEqual(self.gw.status(jid), "success")
        self.assertEqual(self.gw.jobs[jid]["message"], handler.NOT_FOUND_MESSAGE)

    def test_found_still_says_ok(self):
        jid = self.gw.add_job("autohelperbot", {"vin": VIN})
        self.assertTrue(self.worker_with(JobOutput(result={"found": True}, payload={"vin": VIN})).process_one())
        self.assertEqual(self.gw.jobs[jid]["message"], "ok")

    def test_a_failed_scrape_is_an_error_with_the_reason(self):
        jid = self.gw.add_job("autohelperbot", {"vin": VIN})
        self.assertTrue(self.worker_with(RuntimeError("Login rejected: 'bad'")).process_one())
        self.assertEqual(self.gw.status(jid), "error")
        self.assertIn("Login rejected", self.gw.jobs[jid]["message"])


if __name__ == "__main__":
    unittest.main()
