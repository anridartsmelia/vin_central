"""
IAAI (iaai.com) search CSV exporter.

Flow:
  1. Open IAAI in a persistent (cookie-remembering) browser context.
  2. Go to the dashboard; if logged out, IAAI redirects to login.iaai.com
     (OIDC). Log in with IAAI_EMAIL / IAAI_PASSWORD.
  3. Navigate to https://www.iaai.com/Search
  4. Click the "More" dropdown (#moreAction), then the "Download" link
     (#SearchPageExportToCSV), and save the CSV into data/.

Run:
    python iaai_scraper.py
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
PROFILE_DIR = Path(os.getenv("PROFILES_DIR", str(ROOT))) / ".pw-profile-iaai"

BASE_URL = "https://www.iaai.com"
DASHBOARD_URL = f"{BASE_URL}/Dashboard/Default"
SEARCH_URL = f"{BASE_URL}/Search"

# ---- Selectors ----
LOGIN_EMAIL_SELECTORS = ["input#Email", "input[name='Input.Email']"]
LOGIN_PASSWORD_SELECTORS = ["input#Password", "input[name='Input.Password']"]
LOGIN_SUBMIT_SELECTORS = [
    "button[type='submit']:has-text('Log in')",
    "button[type='submit']",
    "button:has-text('Log in')",
]
# Cookie / interstitial dismissers (site shows a regional modal + cookie bar).
DISMISS_SELECTORS = [
    "button:has-text('I understand')",
    "button:has-text('I Understand')",
]
# Search page export controls (provided).
MORE_SELECTORS = ["a#moreAction", "#moreAction"]
EXPORT_SELECTORS = ["a#SearchPageExportToCSV", "#SearchPageExportToCSV"]

# A logged-out signal on the login domain.
LOGIN_HOST = "login.iaai.com"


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


def dismiss_overlays(page) -> None:
    """Close the regional interstitial and cookie banner if present."""
    for sel in DISMISS_SELECTORS:
        try:
            loc = page.locator(sel).first
            if loc.is_visible():
                loc.click()
                log(f"Dismissed overlay ({sel}).")
                page.wait_for_timeout(400)
        except Exception:
            continue
    # A leftover regional dialog can be closed with Escape.
    try:
        page.keyboard.press("Escape")
    except Exception:
        pass


def capture_debug(page, tag: str) -> None:
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        shot = DATA_DIR / f"iaai_{tag}_{datetime.now():%Y%m%d_%H%M%S}.png"
        page.screenshot(path=str(shot), full_page=True)
        log(f"Saved debug screenshot -> {shot}")
    except Exception as e:
        log(f"(could not save debug screenshot: {e})")


def on_login_page(page) -> bool:
    return LOGIN_HOST in page.url


def do_login(page, email: str, password: str) -> None:
    log("Opening dashboard (redirects to login if logged out)...")
    page.goto(DASHBOARD_URL, wait_until="domcontentloaded")
    page.wait_for_timeout(2500)

    # Genuinely logged in = on iaai.com (not the login host) AND a positive
    # logout control. "No 'Log In' link" alone gives false positives.
    if not on_login_page(page) and is_logged_in_iaai(page):
        log("Already logged in (session reused).")
        return

    # Logged out but not on the login form yet -> force the redirect.
    if not on_login_page(page) and not first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=2000):
        page.goto(DASHBOARD_URL, wait_until="domcontentloaded")
        page.wait_for_timeout(2000)

    email_field = first_visible(page, LOGIN_EMAIL_SELECTORS, timeout=15000)
    if not email_field:
        capture_debug(page, "login_no_form")
        raise RuntimeError("Could not find the IAAI email field on the login page.")
    email_field.fill(email)

    pw_field = first_visible(page, LOGIN_PASSWORD_SELECTORS, timeout=5000)
    if not pw_field:
        raise RuntimeError("Could not find the IAAI password field.")
    pw_field.fill(password)

    submit = first_visible(page, LOGIN_SUBMIT_SELECTORS, timeout=5000)
    if not submit:
        raise RuntimeError("Could not find the IAAI 'Log in' button.")
    log("Submitting login...")
    submit.click()

    # Success requires a POSITIVE marker: after the OIDC round-trip lands us
    # back on iaai.com, go to the dashboard and confirm a 'Log Out' link (or
    # account menu) is present. "No 'Log In' link" alone is NOT reliable —
    # transient redirect pages have neither.
    deadline = time.time() + 45
    while time.time() < deadline:
        page.wait_for_timeout(1500)

        # Inline credential error on the login form?
        try:
            err = page.locator(".validation-summary-errors, .field-validation-error").first
            if err.is_visible():
                txt = (err.inner_text() or "").strip()
                if txt:
                    capture_debug(page, "login_failed")
                    raise RuntimeError(f"IAAI login rejected: {txt[:200]!r}")
        except RuntimeError:
            raise
        except Exception:
            pass  # tolerate mid-navigation

        # Once we're off the login host, re-load the dashboard and check for a
        # real authenticated marker.
        if not on_login_page(page):
            try:
                page.goto(DASHBOARD_URL, wait_until="domcontentloaded")
                page.wait_for_timeout(2000)
            except Exception:
                continue
            if on_login_page(page):
                # Bounced back to login => not authenticated.
                continue
            if is_logged_in_iaai(page):
                log("Login verified (authenticated: account/Log Out present).")
                return
            # On iaai.com but still showing 'Log In' => extra step or failure.
            capture_debug(page, "after_submit")
            state = login_state_text(page)
            raise RuntimeError(
                "Submitted credentials but the site still shows a logged-out "
                f"navbar. Likely an extra step (2FA/terms/consent) or bad "
                f"credentials. Page said: {state!r}. See data/iaai_after_submit_*.png."
            )

    capture_debug(page, "login_timeout")
    raise RuntimeError(
        "IAAI login could not be verified within 45s (wrong credentials, OIDC "
        "stall, or a bot challenge). See data/iaai_login_*.png."
    )


def is_logged_in_iaai(page) -> bool:
    """Positive authenticated marker: a 'Log Out'/'Sign Out' control exists.

    The current iaai.com header tucks Log Out inside the collapsed account
    menu (the bar shows the member's name/initials instead), so its innerText
    can be empty. Match on textContent too, and on a logout href — still a
    POSITIVE marker: a guest page has no logout control at all.
    """
    try:
        return page.evaluate(
            "() => [...document.querySelectorAll('a,button')]"
            ".some(e => /log ?out|sign ?out/i.test("
            "((e.innerText||'') + ' ' + (e.textContent||'')).trim())"
            " || /log-?out|sign-?out/i.test(e.getAttribute('href')||''))"
        )
    except Exception:
        return False


def login_state_text(page) -> str:
    """Grab a short snippet of what's on screen for diagnostics."""
    try:
        return page.evaluate(
            "() => (document.querySelector('h1,h2,.alert,.validation-summary-errors')"
            "||document.body).innerText.trim().slice(0,160)"
        )
    except Exception:
        return ""


def export_csv(page) -> Path:
    log("Navigating to the Search page...")
    page.goto(SEARCH_URL, wait_until="domcontentloaded")
    page.wait_for_timeout(3000)
    dismiss_overlays(page)

    more = first_visible(page, MORE_SELECTORS, timeout=20000)
    if not more:
        capture_debug(page, "no_more_button")
        raise RuntimeError("Could not find the 'More' dropdown (#moreAction).")
    log("Opening the 'More' dropdown...")
    more.click()
    page.wait_for_timeout(1000)

    export_link = first_visible(page, EXPORT_SELECTORS, timeout=8000)
    if not export_link:
        capture_debug(page, "no_export_link")
        raise RuntimeError("Could not find the 'Download' link (#SearchPageExportToCSV).")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    log("Clicking 'Download' and waiting for the CSV...")
    with page.expect_download(timeout=60000) as dl_info:
        export_link.click()
    download = dl_info.value

    suggested = download.suggested_filename or "iaai_search.csv"
    ext = Path(suggested).suffix or ".csv"
    target = DATA_DIR / f"iaai_search_{datetime.now():%Y%m%d_%H%M%S}{ext}"
    download.save_as(str(target))
    log(f"Saved CSV -> {target}")
    return target


def main() -> int:
    load_dotenv(ROOT / ".env")
    email = os.getenv("IAAI_EMAIL")
    password = os.getenv("IAAI_PASSWORD")
    headless = os.getenv("HEADLESS", "false").strip().lower() == "true"

    if not email or not password:
        log("ERROR: IAAI_EMAIL and IAAI_PASSWORD must be set in apps/scrapers/.env")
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
            do_login(page, email, password)
            target = export_csv(page)
            log(f"Done. CSV at: {target}")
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
