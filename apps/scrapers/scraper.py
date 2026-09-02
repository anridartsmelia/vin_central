"""
Copart inventory-search CSV exporter.

Flow:
  1. Open Copart in a persistent (cookie-remembering) browser context.
  2. If not already logged in, log in with COPART_EMAIL / COPART_PASSWORD.
  3. Trigger the homepage "Search inventory" search.
  4. Click the "Export" button on the results page and save the CSV
     into data/copart_inventory_<timestamp>.csv

This is intentionally verbose and defensive: Copart changes its markup and
runs bot detection, so each step logs what it is doing and tries a few
selector fallbacks before giving up.

Run:
    python scraper.py
"""

import os
import sys
import time
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
# Override PROFILES_DIR to keep login sessions on a mounted volume.
PROFILE_DIR = Path(os.getenv("PROFILES_DIR", str(ROOT))) / ".pw-profile"

BASE_URL = "https://www.copart.com"
LOGIN_URL = f"{BASE_URL}/login"

# ---- Selector candidates (tried in order until one is found) ----
# STRATEGY: authenticate ON the results/export page. Clicking "Export" while
# logged out makes Copart pop its "Member sign in" MODAL on the same page and
# same app instance. We fill that modal, submit, then click Export again to
# download. This avoids the two-login-surface mismatch (logging in elsewhere
# leaves the results page logged-out).

# The "Member sign in" modal fields (as they appear ON the results page).
LOGIN_EMAIL_SELECTORS = [
    "input#email-member-number",
    "input[data-uname='loginPublicloginmodalusername']",
    "input#username",
]
LOGIN_PASSWORD_SELECTORS = [
    "input#member-password",
    "input[data-uname='loginPublicloginmodalpassword']",
    "input#password",
]
# NOTE: the modal's submit button is labelled "Continue" (not "Sign in").
LOGIN_SUBMIT_SELECTORS = [
    "button:has-text('Continue')",
    "button[data-uname='loginSigninmemberbutton']",
    "button:text-is('Sign in')",
]
# Navbar "Sign in" button = we are logged OUT.
SIGNIN_TRIGGER_SELECTORS = [
    "button[data-uname='homePageSignIn']",
    "button:text-is('Sign in')",
    "a:has-text('Sign In')",
]
# Cookie consent banner (decline non-essential per privacy default).
COOKIE_REJECT_SELECTORS = [
    "button:has-text('Reject All')",
    "button:has-text('Reject all')",
    "#onetrust-reject-all-handler",
]
SEARCH_SUBMIT_SELECTORS = [
    "button[data-uname='homepageHeadersearchsubmit']",
    "button[aria-label='Search inventory']",
    "button.search-btn",
]
EXPORT_SELECTORS = [
    "button.export-csv-button",
    "button:has(span.csv-download)",
    "button:has-text('Export')",
]
# Elements that only appear in the logged-in Member portal.
LOGGED_IN_MARKERS = [
    "text=/Member number/i",
    "a:has-text('Bid status')",
    "a:has-text('Dashboard')",
    "text=/Welcome!/",
]


def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def first_visible(page, selectors, timeout=8000):
    """Return the first locator from `selectors` that becomes visible, else None."""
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


def dismiss_cookie_banner(page) -> None:
    """Decline non-essential cookies if the consent banner is present."""
    for sel in COOKIE_REJECT_SELECTORS:
        try:
            loc = page.locator(sel).first
            if loc.is_visible():
                loc.click()
                log("Dismissed cookie banner (Reject All).")
                page.wait_for_timeout(500)
                return
        except Exception:
            continue


def is_logged_in(page) -> bool:
    for sel in LOGGED_IN_MARKERS:
        try:
            if page.locator(sel).first.is_visible():
                return True
        except Exception:
            continue
    return False


def signin_button_visible(page) -> bool:
    """True if a navbar 'Sign in' trigger is visible (i.e. NOT logged in)."""
    for sel in SIGNIN_TRIGGER_SELECTORS:
        try:
            if page.locator(sel).first.is_visible():
                return True
        except Exception:
            continue
    return False


def authenticate_in_modal(page, email: str, password: str) -> None:
    """Fill and submit the 'Member sign in' modal that Copart pops when an
    action (Export) is attempted while logged out. Assumes the modal is open."""
    email_field = first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=10000)
    if not email_field:
        raise RuntimeError("Auth modal email field not found.")
    email_field.fill(email)

    pw_field = first_visible(page, LOGIN_PASSWORD_SELECTORS, timeout=5000)
    if not pw_field:
        raise RuntimeError("Auth modal password field not found.")
    pw_field.fill(password)

    submit = first_visible(page, LOGIN_SUBMIT_SELECTORS, timeout=5000)
    if not submit:
        raise RuntimeError("Auth modal submit button ('Continue') not found.")
    log("Submitting credentials in the export-page modal...")
    submit.click()

    # Success = the modal closes AND the navbar 'Sign in' is gone.
    deadline = time.time() + 30
    while time.time() < deadline:
        page.wait_for_timeout(1000)
        err = login_error_text(page)
        if err:
            capture_debug(page, "login_failed")
            raise RuntimeError(f"Login rejected by Copart: {err!r}")
        modal_open = bool(first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=400))
        if not modal_open and not signin_button_visible(page):
            log("Authenticated (modal closed, navbar 'Sign in' gone).")
            return

    capture_debug(page, "login_timeout")
    raise RuntimeError(
        "Could not verify login within 30s after submitting the modal "
        "(credentials rejected, or a bot/CAPTCHA challenge). See data/login_*.png."
    )


LOGIN_ERROR_SELECTORS = [
    "text=/incorrect|invalid|not recognized|does not match|try again|is not valid/i",
    ".error-message",
    "[class*='error']:visible",
]


def login_error_text(page):
    """Return visible login-error text if an error/validation message is shown."""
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


def capture_debug(page, tag: str) -> None:
    """Save a screenshot + page text for post-mortem debugging."""
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        shot = DATA_DIR / f"{tag}_{datetime.now():%Y%m%d_%H%M%S}.png"
        page.screenshot(path=str(shot), full_page=True)
        log(f"Saved debug screenshot -> {shot}")
    except Exception as e:
        log(f"(could not save debug screenshot: {e})")


def run_search(page, query: str) -> None:
    """Reach the results/export page. The results URL carries a session qId,
    so we must trigger it via the homepage 'Search inventory' button rather
    than navigating to a fixed URL."""
    log("Opening homepage to run inventory search...")
    page.goto(BASE_URL, wait_until="domcontentloaded")
    page.wait_for_timeout(1500)
    dismiss_cookie_banner(page)

    if query:
        search_box = first_visible(page, ["input#input-search",
                                          "input[data-uname='homeFreeFormSearch']",
                                          "input[type='search']"], timeout=8000)
        if search_box:
            search_box.fill(query)
            log(f"Entered search query: {query!r}")

    submit = first_visible(page, SEARCH_SUBMIT_SELECTORS, timeout=15000)
    if not submit:
        raise RuntimeError("Could not find the 'Search inventory' button.")
    log("Clicking 'Search inventory'...")
    submit.click()

    # Wait for the results grid + Export button to render.
    page.wait_for_load_state("domcontentloaded")
    export_btn = first_visible(page, EXPORT_SELECTORS, timeout=25000)
    if not export_btn:
        capture_debug(page, "no_export_button")
        raise RuntimeError("Results page did not show an Export button.")
    dismiss_cookie_banner(page)
    log("Results page loaded (Export button present).")


def _click_export(page):
    btn = first_visible(page, EXPORT_SELECTORS, timeout=20000)
    if not btn:
        raise RuntimeError("Export button not found on the results page.")
    btn.click()


def export_csv(context, page, email: str, password: str) -> Path:
    """Click Export. If the auth modal appears (logged out), authenticate on
    this same page, then click Export again to actually download."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    holder = {}
    page.on("download", lambda d: holder.setdefault("dl", d))

    log("Clicking 'Export'...")
    _click_export(page)

    # Wait ~12s for EITHER a download (already logged in) OR the auth modal.
    deadline = time.time() + 12
    need_auth = False
    while time.time() < deadline:
        if "dl" in holder:
            break
        if first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=400):
            need_auth = True
            break
        page.wait_for_timeout(300)

    if need_auth:
        log("Not logged in -> auth modal popped on the export page.")
        authenticate_in_modal(page, email, password)
        page.wait_for_timeout(1500)
        # Copart may auto-resume the export after login; give it a moment.
        if "dl" not in holder:
            log("Re-clicking 'Export' now that we're authenticated...")
            _click_export(page)

    # Final wait for the download to arrive.
    deadline = time.time() + 60
    while "dl" not in holder and time.time() < deadline:
        page.wait_for_timeout(500)

    if "dl" not in holder:
        capture_debug(page, "export_no_download")
        raise RuntimeError(
            "Export was clicked but no CSV download started. See data/export_*.png."
        )

    download = holder["dl"]
    suggested = download.suggested_filename or "copart_inventory.csv"
    ext = Path(suggested).suffix or ".csv"
    target = DATA_DIR / f"copart_inventory_{datetime.now():%Y%m%d_%H%M%S}{ext}"
    download.save_as(str(target))
    log(f"Saved CSV -> {target}")
    return target


def main() -> int:
    load_dotenv(ROOT / ".env")
    email = os.getenv("COPART_EMAIL")
    password = os.getenv("COPART_PASSWORD")
    query = os.getenv("COPART_SEARCH_QUERY", "").strip()
    headless = os.getenv("HEADLESS", "false").strip().lower() == "true"

    if not email or not password:
        log("ERROR: COPART_EMAIL and COPART_PASSWORD must be set in apps/scrapers/.env")
        return 1

    PROFILE_DIR.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE_DIR),
            headless=headless,
            accept_downloads=True,
            viewport={"width": 1440, "height": 900},
            user_agent=(
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/125.0.0.0 Safari/537.36"
            ),
        )
        page = context.pages[0] if context.pages else context.new_page()

        try:
            # Flow: search -> click Export -> (auth modal appears if logged
            # out) -> authenticate on the same page -> Export downloads CSV.
            run_search(page, query)
            target = export_csv(context, page, email, password)
            log(f"Done. CSV at: {target}")
            return 0
        except PWTimeout as e:
            log(f"Timeout: {e}")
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
