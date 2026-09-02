"""
autoastat.com salvage-auction lot scraper (human-assisted, no evasion).

Flow:
  1. Open autoastat.com in a persistent (cookie-remembering) browser context.
  2. If Cloudflare shows a human-check, YOU click it once in the visible window.
     The cf_clearance cookie is saved in the persistent profile and reused on
     later runs, so most runs skip the check until it expires.
  3. Log in at /en/login with AUTOASTAT_EMAIL / AUTOASTAT_PASSWORD (Symfony form,
     "keep me signed in" checked so the login session persists).
  4. Enter a VIN (or lot #) in the header search box and submit.
  5. Scrape everything on the result page: key/value fields, tables, images,
     headings, links, raw HTML, and a full-page screenshot.

This script does NOT try to defeat or hide from bot-detection. When Cloudflare
challenges, it waits for a human to solve it and then reuses the resulting
session cookie.

Usage:
    python autoastat_scraper.py <VIN_OR_LOT>
    # e.g. python autoastat_scraper.py 1N4AL3AP8EN388880
"""

import os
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
PROFILE_DIR = Path(os.getenv("PROFILES_DIR", str(ROOT))) / ".pw-profile-autoastat"

BASE_URL = "https://autoastat.com"
LOGIN_URL = f"{BASE_URL}/en/login"

# Fixed User-Agent: kept stable across runs so we don't invalidate the
# cf_clearance cookie (Cloudflare binds clearance to UA + IP).
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/125.0.0.0 Safari/537.36"
)

# ---- Selectors ----
LOGIN_EMAIL_SELECTORS = ["input#_username", "input[name='_username']"]
LOGIN_PASSWORD_SELECTORS = ["input#_password", "input[name='_password']"]
LOGIN_REMEMBER_SELECTORS = ["input#_remember_me", "input[name='_remember_me']"]
LOGIN_SUBMIT_SELECTORS = [
    "form[action$='/login'] button[type='submit']",
    "button:has-text('LOGIN')",
    "button:has-text('Login')",
]
LOGIN_ERROR_SELECTORS = [".alert-danger", ".alert.alert-error", ".help-block"]

SEARCH_INPUT_SELECTORS = [
    "input#search_lot_by_identifier_form_field",
    "input[name='search_lot_by_identifier_form[field]']",
    "input[placeholder*='VIN']",
]
SEARCH_SUBMIT_SELECTORS = [
    "button[type='submit']:has(i.icon-search)",
    "button:has(i.icon-search)",
    "form[name='search_lot_by_identifier_form'] button[type='submit']",
]


def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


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
        shot = DATA_DIR / f"autoastat_{tag}_{datetime.now():%Y%m%d_%H%M%S}.png"
        page.screenshot(path=str(shot), full_page=True)
        log(f"Saved debug screenshot -> {shot}")
    except Exception as e:
        log(f"(could not save debug screenshot: {e})")


def on_login_page(page) -> bool:
    return "/login" in page.url


def cloudflare_challenge_present(page) -> bool:
    """Detect Cloudflare's interstitial 'verify you are human' page."""
    try:
        title = (page.title() or "").lower()
    except Exception:
        title = ""
    if "just a moment" in title or "attention required" in title:
        return True
    try:
        return page.evaluate(
            "() => /verify you are human|performing security verification|"
            "checking your browser|needs to review the security/i"
            ".test(document.body ? document.body.innerText : '')"
        )
    except Exception:
        return False


def handle_cloudflare(page, headless: bool, timeout_s: int = 180) -> None:
    """Log whether the Cloudflare clearance is still valid (skipped) or a check
    was shown (prompt the human to solve it). We never solve/bypass it — we just
    wait for the user, then rely on the persisted cf_clearance cookie."""
    if not cloudflare_challenge_present(page):
        log("Cloudflare: SKIPPED — existing clearance still valid, no click needed.")
        return

    log("Cloudflare: PROMPTED — clearance absent/expired.")
    if headless:
        capture_debug(page, "cloudflare_headless")
        raise RuntimeError(
            "Cloudflare check appeared but the browser is headless. Re-run with "
            "HEADLESS=false and click 'Verify you are human' once in the window."
        )
    log("=" * 70)
    log(">>> Please click the 'Verify you are human' checkbox in the window. <<<")
    log(f">>> Waiting up to {timeout_s}s for you to complete it...           <<<")
    log("=" * 70)
    t0 = time.time()
    deadline = t0 + timeout_s
    while time.time() < deadline:
        page.wait_for_timeout(1500)
        if not cloudflare_challenge_present(page):
            log(f"Cloudflare: cleared by you in {time.time() - t0:.0f}s — clearance "
                "cookie now saved to the profile for reuse.")
            page.wait_for_timeout(1500)
            return
    raise RuntimeError("Cloudflare check was not completed within the wait window.")


def is_logged_in(page) -> bool:
    """Positive marker: a logout link / account menu, and no login form."""
    try:
        has_logout = page.evaluate(
            "() => [...document.querySelectorAll('a')]"
            ".some(a => /logout|log out|sign out|profile|account/i"
            ".test((a.getAttribute('href')||'') + ' ' + (a.innerText||'')))"
        )
    except Exception:
        has_logout = False
    login_form = first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=400)
    return bool(has_logout) and not login_form


def do_login(page, email: str, password: str, headless: bool) -> None:
    log("Opening login page...")
    page.goto(LOGIN_URL, wait_until="domcontentloaded")
    page.wait_for_timeout(1500)
    handle_cloudflare(page, headless)

    if not on_login_page(page) and is_logged_in(page):
        log("Login: SKIPPED — session reused from the persistent profile.")
        return

    email_field = first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=15000)
    if not email_field:
        capture_debug(page, "login_no_form")
        raise RuntimeError("Could not find the email/username field.")
    email_field.fill(email)

    pw_field = first_visible(page, LOGIN_PASSWORD_SELECTORS, timeout=5000)
    if not pw_field:
        raise RuntimeError("Could not find the password field.")
    pw_field.fill(password)

    remember = first_visible(page, LOGIN_REMEMBER_SELECTORS, timeout=2000)
    if remember:
        try:
            remember.check()
        except Exception:
            pass

    submit = first_visible(page, LOGIN_SUBMIT_SELECTORS, timeout=5000)
    if not submit:
        raise RuntimeError("Could not find the LOGIN button.")
    log("Submitting login...")
    submit.click()

    deadline = time.time() + 30
    while time.time() < deadline:
        page.wait_for_timeout(1000)
        if cloudflare_challenge_present(page):
            handle_cloudflare(page, headless)
        if on_login_page(page):
            err = first_visible(page, LOGIN_ERROR_SELECTORS, timeout=400)
            if err:
                try:
                    txt = (err.inner_text() or "").strip()
                except Exception:
                    txt = ""
                if txt:
                    capture_debug(page, "login_failed")
                    raise RuntimeError(f"Login rejected: {txt[:200]!r}")
            continue
        if is_logged_in(page):
            log("Login verified (logged-in marker present).")
            return

    capture_debug(page, "login_timeout")
    raise RuntimeError(
        "Login could not be verified within 30s (wrong credentials or a "
        "challenge). See data/autoastat_login_*.png."
    )


SCRAPE_JS = r"""
() => {
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();

  const keyValues = {};
  document.querySelectorAll('tr').forEach(tr => {
    const cells = [...tr.querySelectorAll('th,td')].map(c => clean(c.innerText));
    if (cells.length === 2 && cells[0]) keyValues[cells[0]] = cells[1];
  });
  document.querySelectorAll('dl').forEach(dl => {
    const dts = [...dl.querySelectorAll('dt')];
    const dds = [...dl.querySelectorAll('dd')];
    dts.forEach((dt, i) => { if (dds[i]) keyValues[clean(dt.innerText)] = clean(dds[i].innerText); });
  });

  const tables = [...document.querySelectorAll('table')].map(t => ({
    headers: [...t.querySelectorAll('thead th')].map(th => clean(th.innerText)),
    rows: [...t.querySelectorAll('tbody tr')].map(tr =>
      [...tr.querySelectorAll('td,th')].map(td => clean(td.innerText))
    ).filter(r => r.some(c => c)),
  }));

  const headings = [...document.querySelectorAll('h1,h2,h3,h4')]
    .map(h => clean(h.innerText)).filter(Boolean);

  const images = [...new Set(
    [...document.querySelectorAll('img')].map(i => i.currentSrc || i.src)
      .filter(s => s && !s.startsWith('data:'))
  )];

  const links = [...new Set(
    [...document.querySelectorAll('a')].map(a => a.href).filter(Boolean)
  )].slice(0, 200);

  const jsonBlocks = [...document.querySelectorAll('script[type="application/json"], script[type="application/ld+json"]')]
    .map(s => { try { return JSON.parse(s.textContent); } catch { return null; } })
    .filter(Boolean);

  return {
    url: location.href,
    title: document.title,
    headings,
    keyValues,
    tables,
    images,
    links,
    jsonBlocks,
    mainText: clean((document.querySelector('main, .container, body') || document.body).innerText).slice(0, 20000),
  };
}
"""


def search_and_scrape(page, query: str, headless: bool) -> dict:
    log("Locating the search box...")
    box = first_visible(page, SEARCH_INPUT_SELECTORS, timeout=20000)
    if not box:
        page.goto(BASE_URL + "/en", wait_until="domcontentloaded")
        page.wait_for_timeout(2000)
        handle_cloudflare(page, headless)
        box = first_visible(page, SEARCH_INPUT_SELECTORS, timeout=15000)
    if not box:
        capture_debug(page, "no_search_box")
        raise RuntimeError("Could not find the search input.")

    box.fill(query)
    log(f"Entered query {query!r}; submitting search...")
    submit = first_visible(page, SEARCH_SUBMIT_SELECTORS, timeout=8000)
    if submit:
        submit.click()
    else:
        box.press("Enter")

    try:
        page.wait_for_load_state("networkidle", timeout=30000)
    except PWTimeout:
        page.wait_for_timeout(4000)
    if cloudflare_challenge_present(page):
        handle_cloudflare(page, headless)
    page.wait_for_timeout(1500)

    log(f"Scraping result page: {page.url}")
    return page.evaluate(SCRAPE_JS)


def save_outputs(page, query: str, data: dict) -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe = "".join(c for c in query if c.isalnum()) or "query"
    base = DATA_DIR / f"autoastat_{safe}_{stamp}"

    json_path = base.with_suffix(".json")
    json_path.write_text(json.dumps(data, indent=2, ensure_ascii=False))
    log(f"Saved structured data -> {json_path}")

    try:
        (base.with_suffix(".html")).write_text(page.content(), encoding="utf-8")
        log(f"Saved raw HTML       -> {base.with_suffix('.html')}")
    except Exception as e:
        log(f"(could not save HTML: {e})")

    try:
        page.screenshot(path=str(base.with_suffix(".png")), full_page=True)
        log(f"Saved screenshot     -> {base.with_suffix('.png')}")
    except Exception as e:
        log(f"(could not save screenshot: {e})")

    return json_path


def main() -> int:
    load_dotenv(ROOT / ".env")
    email = os.getenv("AUTOASTAT_EMAIL")
    password = os.getenv("AUTOASTAT_PASSWORD")
    headless = os.getenv("HEADLESS", "false").strip().lower() == "true"

    query = sys.argv[1] if len(sys.argv) > 1 else os.getenv("AUTOASTAT_VIN", "")
    query = query.strip()

    if not email or not password:
        log("ERROR: AUTOASTAT_EMAIL and AUTOASTAT_PASSWORD must be set in apps/scrapers/.env")
        return 1
    if not query:
        log("ERROR: provide a VIN/lot as an argument: python autoastat_scraper.py <VIN>")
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
            do_login(page, email, password, headless)
            data = search_and_scrape(page, query, headless)
            path = save_outputs(page, query, data)
            log(
                f"Done. {len(data.get('keyValues', {}))} fields, "
                f"{len(data.get('tables', []))} tables, "
                f"{len(data.get('images', []))} images. -> {path}"
            )
            return 0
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
