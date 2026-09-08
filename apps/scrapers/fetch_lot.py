#!/usr/bin/env python
"""Read one Copart lot through the saved scraper session.

Copart masks the last six VIN characters for anonymous visitors, and the
platform is keyed on the full 17. This reuses scraper.py's persistent profile
and its login helper — no second credential path.

    .venv/bin/python fetch_lot.py 65206806
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

import scraper  # the existing login flow, selectors and profile location

DETAIL = "https://www.copart.com/public/data/lotdetails/solr/{lot}"


def fetch(page, lot: str) -> dict:
    """Fetch in-page so the session cookies apply."""
    return page.evaluate(
        """async (url) => {
             const r = await fetch(url, { headers: { Accept: 'application/json' },
                                          credentials: 'include' });
             return { status: r.status, body: await r.text() };
           }""",
        DETAIL.format(lot=lot),
    )


def main() -> int:
    lot = (sys.argv[1] if len(sys.argv) > 1 else "").strip()
    if not lot.isdigit():
        print("usage: fetch_lot.py <lot-number>")
        return 2

    load_dotenv(scraper.ROOT / ".env")
    email, password = os.getenv("COPART_EMAIL"), os.getenv("COPART_PASSWORD")
    headless = os.getenv("HEADLESS", "true").strip().lower() == "true"
    scraper.PROFILE_DIR.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            user_data_dir=str(scraper.PROFILE_DIR),
            headless=headless,
            viewport={"width": 1440, "height": 900},
            user_agent=("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) "
                        "Chrome/125.0.0.0 Safari/537.36"),
        )
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        try:
            page.goto(f"{scraper.BASE_URL}/lot/{lot}", wait_until="domcontentloaded",
                      timeout=60000)
            scraper.dismiss_cookie_banner(page)
            logged_in = scraper.is_logged_in(page)
            scraper.log(f"session: {'logged in' if logged_in else 'anonymous'}")

            if not logged_in:
                if not (email and password):
                    scraper.log("ERROR: not logged in and COPART_EMAIL/PASSWORD unset")
                    return 1
                # scraper.py opens the modal by clicking Export on a results
                # page; a lot page has no such trigger, so use the navbar.
                trigger = scraper.first_visible(page, scraper.SIGNIN_TRIGGER_SELECTORS)
                if trigger is None:
                    scraper.capture_debug(page, "no_signin_trigger")
                    scraper.log("ERROR: no 'Sign in' control on the lot page")
                    return 1
                trigger.click()
                page.wait_for_timeout(2500)
                scraper.authenticate_in_modal(page, email, password)
                page.goto(f"{scraper.BASE_URL}/lot/{lot}", wait_until="domcontentloaded",
                          timeout=60000)

            res = fetch(page, lot)
            if res["status"] != 200:
                scraper.log(f"ERROR: lot detail returned HTTP {res['status']}")
                return 1
            data = json.loads(res["body"])
            if data.get("returnCode") != 1:
                scraper.log(f"ERROR: {data.get('returnCodeDesc')}")
                return 1

            ld = data["data"]["lotDetails"]
            out = scraper.DATA_DIR / f"copart_lot_{lot}.json"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(ld, indent=2))
            vin = ld.get("fv", "")
            scraper.log(f"VIN {vin} ({'FULL' if '*' not in vin else 'STILL MASKED'})")
            scraper.log(f"{ld.get('ld','').strip()} · lot {ld.get('ln')} · {ld.get('yn')}")
            scraper.log(f"saved {out}")
            return 0 if "*" not in vin else 1
        finally:
            ctx.close()


if __name__ == "__main__":
    sys.exit(main())
