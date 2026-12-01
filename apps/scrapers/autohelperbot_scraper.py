"""
autohelperbot.com scraper — auth + per-VIN detail scrape.

Flow:
  1. Open autohelperbot.com in a persistent (cookie-remembering) browser context.
  2. Log in at /en/login (email/password) if not already logged in.
  3. If a VIN is given, search it (header search -> /en/car/{vin}_{id}) and
     scrape EVERYTHING on the detail page: header, characteristics, price-by-month,
     trade history, exterior condition, VIN decoder, similar lots and all photos.
  4. Save a structured JSON (with the full raw text) and a screenshot to data/.

Usage:
    python autohelperbot_scraper.py               # auth only
    python autohelperbot_scraper.py <VIN>         # auth + scrape that VIN

Exit codes: 0 done, 1 credentials missing, 2 timeout, 3 other error, 4 AutoHelperBot has no lot for the VIN.
"""

import os
import re
import sys
import time
import json
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
# Override PROFILES_DIR to keep login sessions on a mounted volume.
PROFILE_DIR = Path(os.getenv("PROFILES_DIR", str(ROOT))) / ".pw-profile-autohelperbot"

BASE_URL = "https://autohelperbot.com"
LOGIN_URL = f"{BASE_URL}/en/login"

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/125.0.0.0 Safari/537.36"
)

# ---- Selectors ----
LOGIN_EMAIL_SELECTORS = [
    "form[action$='/login'] input[name='email']",
    "input[name='email']",
    "input[type='text'][placeholder*='mail']",
]
LOGIN_PASSWORD_SELECTORS = [
    "input#password_field",
    "form[action$='/login'] input[name='password']",
    "input[name='password']",
]
LOGIN_SUBMIT_SELECTORS = [
    "form[action$='/login'] button[type='submit']",
    "form[action$='/login'] input[type='submit']",
    "button:has-text('Sign in')",
    "button:has-text('Login')",
]
LOGIN_ERROR_SELECTORS = [
    ".alert-danger", ".invalid-feedback", ".alert.alert-error",
    "text=/incorrect|invalid|do not match|failed|wrong/i",
]
# Positive logged-in markers: a logout/account link somewhere on the page.
LOGGED_IN_JS = (
    "() => [...document.querySelectorAll('a')].some(a => "
    "/logout|log ?out|sign ?out|profile|account|cabinet|dashboard/i"
    ".test((a.getAttribute('href')||'') + ' ' + (a.innerText||'')))"
)


def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def goto(page, url: str, tries: int = 3) -> None:
    """Navigate with a few retries to ride out transient DNS/network blips."""
    last = None
    for attempt in range(tries):
        try:
            page.goto(url, wait_until="domcontentloaded")
            return
        except Exception as e:
            last = e
            log(f"navigation to {url} failed ({attempt + 1}/{tries}): {str(e)[:80]}")
            page.wait_for_timeout(2000)
    raise last if last else RuntimeError(f"could not navigate to {url}")


def first_visible(page, selectors, timeout=8000):
    deadline = time.time() + timeout / 1000
    while time.time() < deadline:
        for sel in selectors:
            loc = page.locator(sel).first
            try:
                if loc.is_visible():
                    return loc
            except Exception:
                continue
        page.wait_for_timeout(250)
    return None


def capture_debug(page, tag: str) -> None:
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        shot = DATA_DIR / f"autohelperbot_{tag}_{datetime.now():%Y%m%d_%H%M%S}.png"
        page.screenshot(path=str(shot), full_page=True)
        log(f"Saved debug screenshot -> {shot}")
    except Exception as e:
        log(f"(could not save debug screenshot: {e})")


def on_login_page(page) -> bool:
    return "/login" in page.url


def is_logged_in(page) -> bool:
    try:
        marker = page.evaluate(LOGGED_IN_JS)
    except Exception:
        marker = False
    login_form = first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=400)
    return bool(marker) and not login_form


def login_error_text(page):
    for sel in LOGIN_ERROR_SELECTORS:
        try:
            loc = page.locator(sel).first
            if loc.is_visible():
                txt = (loc.inner_text() or "").strip()
                if txt:
                    return txt[:200]
        except Exception:
            continue
    return None


def do_login(page, email: str, password: str) -> None:
    log("Opening login page...")
    page.goto(LOGIN_URL, wait_until="domcontentloaded")
    page.wait_for_timeout(1500)

    if not on_login_page(page) and is_logged_in(page):
        log("Already logged in (session reused).")
        return

    email_field = first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=15000)
    if not email_field:
        capture_debug(page, "login_no_form")
        raise RuntimeError("Could not find the email field on the login page.")
    email_field.fill(email)

    pw_field = first_visible(page, LOGIN_PASSWORD_SELECTORS, timeout=5000)
    if not pw_field:
        raise RuntimeError("Could not find the password field.")
    pw_field.fill(password)

    submit = first_visible(page, LOGIN_SUBMIT_SELECTORS, timeout=5000)
    if not submit:
        raise RuntimeError("Could not find the login submit button.")
    log("Submitting login...")
    submit.click()

    # Verify: leave /login and show a logged-in marker; else surface the error.
    deadline = time.time() + 30
    while time.time() < deadline:
        page.wait_for_timeout(1000)
        if on_login_page(page):
            err = login_error_text(page)
            if err:
                capture_debug(page, "login_failed")
                raise RuntimeError(f"Login rejected: {err!r}")
            continue
        if is_logged_in(page):
            log("Login verified (logged-in marker present, no login form).")
            return

    capture_debug(page, "login_timeout")
    raise RuntimeError(
        "Login could not be verified within 30s. Wrong credentials, a bot "
        "challenge, or an unexpected page — see data/autohelperbot_login_*.png."
    )


# JS that pulls the raw ingredients off the detail page. Python assembles them.
EXTRACT_JS = r"""
() => {
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const main = document.querySelector('main') || document.body;
  const h1 = clean((document.querySelector('h1') || {}).innerText);
  const photos = [...new Set([...document.querySelectorAll('img')]
    .map(i => i.currentSrc || i.src)
    .filter(s => s && /saturn\.autohelperbot\.com/i.test(s)))];
  const tables = [...document.querySelectorAll('table')].map(t => ({
    headers: [...t.querySelectorAll('thead th')].map(x => clean(x.innerText)),
    rows: [...t.querySelectorAll('tbody tr')].map(tr =>
      [...tr.querySelectorAll('td,th')].map(td => clean(td.innerText))),
  }));
  const reports = {};
  [...document.querySelectorAll('a')].forEach(a => {
    const t = (a.innerText || '').toLowerCase();
    if (t.includes('carfax')) reports.carfax = a.href;
    if (t.includes('autocheck') || t.includes('autockeck')) reports.autocheck = a.href;
  });
  // Characteristics: label/value grid rows (textContent so display:none rows count too).
  const characteristics = {};
  [...document.querySelectorAll('#lot-char-list > .grid')].forEach(row => {
    const cells = [...row.children];
    if (cells.length >= 2) {
      const k = clean(cells[0].textContent);
      const v = clean(cells[1].textContent);
      if (k) characteristics[k] = v;
    }
  });
  // Auction source deep-link if present.
  const auctionLink = (document.querySelector('#lot-char-list a[href*="iaai"], #lot-char-list a[href*="copart"]') || {}).href || null;
  return { h1, title: document.title, url: location.href, photos, tables,
           reports, characteristics, auctionLink, mainText: (main.innerText || '') };
}
"""


def _pairs_between(text: str, start: str, ends: list) -> dict:
    """Parse an alternating label/value block that sits between `start` and the
    first of `ends` in the page's visible text."""
    i = text.find(start)
    if i < 0:
        return {}
    i += len(start)
    j = len(text)
    for e in ends:
        k = text.find(e, i)
        if 0 <= k < j:
            j = k
    lines = [ln.strip() for ln in text[i:j].splitlines() if ln.strip()]
    out = {}
    for a in range(0, len(lines) - 1, 2):
        key, val = lines[a], lines[a + 1]
        if key and val and key not in out:
            out[key] = val
    return out


class LotNotFound(RuntimeError):
    """The search worked and AutoHelperBot answered that it has no lot for this VIN.

    An answer, not a fault: the site was reached, the account was signed in, the search ran. A car that is too new or
    was never sold at a US auction is simply not there (yet). Subclasses RuntimeError so a caller that only knows
    "the scrape raised" still treats it as before; callers that know better catch it and report "not found".
    """

    def __init__(self, vin: str, url: str):
        super().__init__(f"AutoHelperBot has no lot for {vin} (no lot was found; url={url}).")
        self.vin = vin
        self.url = url


# The sentence AutoHelperBot's English search page shows when the VIN matches no lot:
# "Unfortunately, no lot was found in our database by your search criteria."
NO_LOT_RE = re.compile(r"no lot was found", re.I)


def search_outcome(url: str, text: str) -> str:
    """What a page reached by the VIN search means: 'detail' (the car's page), 'not_found' (the search page saying it
    has no lot) or 'unknown' (anything else: a list of lots, a changed layout, an error page)."""
    if "/car/" in (url or ""):
        return "detail"
    if NO_LOT_RE.search(text or ""):
        return "not_found"
    return "unknown"


def _page_text(page) -> str:
    try:
        return page.inner_text("body") or ""
    except Exception:
        return ""


def search_and_scrape(page, vin: str) -> dict:
    log("Opening home and searching the VIN...")
    page.goto(BASE_URL + "/en", wait_until="domcontentloaded")
    page.wait_for_timeout(1200)
    box = first_visible(page, ["input[name='vin']", "input#header-search-vin"], timeout=15000)
    if not box:
        capture_debug(page, "no_search")
        raise RuntimeError("Could not find the VIN search box.")
    box.fill(vin)
    box.press("Enter")
    try:
        page.wait_for_load_state("networkidle", timeout=25000)
    except PWTimeout:
        page.wait_for_timeout(4000)
    page.wait_for_timeout(1200)

    # The "no lot" sentence is rendered after the search page loads; give it a few seconds before calling the page
    # unknown.
    outcome = search_outcome(page.url, _page_text(page))
    deadline = time.time() + 6
    while outcome == "unknown" and time.time() < deadline:
        page.wait_for_timeout(500)
        outcome = search_outcome(page.url, _page_text(page))

    if outcome == "not_found":
        log(f"AutoHelperBot has no lot for {vin} ({page.url}).")
        raise LotNotFound(vin, page.url)
    if outcome != "detail":
        capture_debug(page, "no_detail")
        raise RuntimeError(f"Search did not reach a car detail page (url={page.url}).")

    log(f"Scraping detail page: {page.url}")
    raw = page.evaluate(EXTRACT_JS)
    text = raw.get("mainText", "")

    # Prefer the structured grid; fall back to text pairing only if empty.
    characteristics = raw.get("characteristics") or _pairs_between(
        text, "Characteristics",
        ["Average price by month", "Trade history", "Exterior condition"],
    )
    vin_decoder = _pairs_between(
        text, "VIN Decoder",
        ["Similar lots", "Service", "Help", "Documents"],
    )

    price_by_month, trade_history = [], []
    for tbl in raw.get("tables", []):
        headers = [h.lower() for h in tbl.get("headers", [])]
        rows = tbl.get("rows", [])
        if any("price" in h for h in headers) and len(rows) >= 6 and all(
            re.match(r"\d{4}/\d{2}", (r[0] or "")) for r in rows if r
        ):
            price_by_month = [{"month": r[0], "price": r[1]} for r in rows if len(r) >= 2]
        elif any("auction" in h for h in headers) or any("status" in h for h in headers):
            trade_history = [dict(zip(tbl["headers"], r)) for r in rows if r]

    return {
        "vin": vin,
        "source": "autohelperbot",
        "scraped_at": datetime.now().isoformat(timespec="seconds"),
        "url": raw.get("url"),
        "title": raw.get("title"),
        "headline": raw.get("h1"),
        "reports": raw.get("reports", {}),
        "auction_link": raw.get("auctionLink"),
        "characteristics": characteristics,
        "price_by_month": price_by_month,
        "trade_history": trade_history,
        "vin_decoder": vin_decoder,
        "photos": raw.get("photos", []),
        "raw_text": text,
    }


def save_outputs(page, vin: str, data: dict) -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    base = DATA_DIR / f"autohelperbot_{vin}_{stamp}"
    json_path = base.with_suffix(".json")
    json_path.write_text(json.dumps(data, indent=2, ensure_ascii=False))
    log(f"Saved structured data -> {json_path}")
    try:
        page.screenshot(path=str(base.with_suffix(".png")), full_page=True)
        log(f"Saved screenshot     -> {base.with_suffix('.png')}")
    except Exception as e:
        log(f"(could not save screenshot: {e})")
    return json_path


def main() -> int:
    load_dotenv(ROOT / ".env")
    email = os.getenv("AUTOHELPERBOT_EMAIL")
    password = os.getenv("AUTOHELPERBOT_PASSWORD")
    headless = os.getenv("HEADLESS", "false").strip().lower() == "true"
    vin = (sys.argv[1] if len(sys.argv) > 1 else os.getenv("AUTOHELPERBOT_VIN", "")).strip().upper()

    if not email or not password:
        log("ERROR: AUTOHELPERBOT_EMAIL and AUTOHELPERBOT_PASSWORD must be set in apps/scrapers/.env")
        return 1

    PROFILE_DIR.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE_DIR),
            headless=headless,
            accept_downloads=True,
            viewport={"width": 1440, "height": 900},
            user_agent=USER_AGENT,
        )
        page = context.pages[0] if context.pages else context.new_page()

        try:
            do_login(page, email, password)
            log(f"Auth OK. Logged-in URL: {page.url}")
            if not vin:
                log("No VIN given — auth only. Pass a VIN to scrape: python autohelperbot_scraper.py <VIN>")
                return 0
            data = search_and_scrape(page, vin)
            path = save_outputs(page, vin, data)
            log(
                f"Done. {len(data['characteristics'])} characteristics, "
                f"{len(data['trade_history'])} trade rows, "
                f"{len(data['price_by_month'])} price points, "
                f"{len(data['photos'])} photos. -> {path}"
            )
            return 0
        except LotNotFound as e:
            log(f"Not found: {e}")
            return 4
        except PWTimeout as e:
            log(f"Timeout: {e}")
            capture_debug(page, "timeout")
            return 2
        except Exception as e:
            log(f"ERROR: {e}")
            return 3
        finally:
            if not headless:
                log("Leaving browser open for 5s for inspection...")
                page.wait_for_timeout(5000)
            context.close()


if __name__ == "__main__":
    sys.exit(main())
