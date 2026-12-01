"""AutoHelperBot — one VIN's detail page (login required, office VPN)."""
from __future__ import annotations

import os

from ..config import Settings
from . import JobOutput

# The job message for a search that ran and found no lot. The backend reads `result.found == False`; the words are for
# people reading the job list.
NOT_FOUND_MESSAGE = "not found: AutoHelperBot has no lot for this VIN"


def run(args: dict, cfg: Settings) -> JobOutput:
    from autohelperbot_scraper import PROFILE_DIR, USER_AGENT, LotNotFound, do_login, search_and_scrape
    from playwright.sync_api import sync_playwright

    vin = str(args.get("vin", "")).strip().upper()
    if not vin:
        raise ValueError("autohelperbot job requires args.vin")
    email = os.getenv("AUTOHELPERBOT_EMAIL")
    password = os.getenv("AUTOHELPERBOT_PASSWORD")
    if not email or not password:
        raise RuntimeError("AUTOHELPERBOT_EMAIL / AUTOHELPERBOT_PASSWORD not configured")

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE_DIR), headless=cfg.headless,
            viewport={"width": 1440, "height": 900}, user_agent=USER_AGENT,
        )
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        try:
            do_login(page, email, password)
            data = search_and_scrape(page, vin)
        except LotNotFound as e:
            # The search worked and the site has no lot for this VIN: the job succeeded, with "not found" as its answer.
            # No payload, so the backend stores no record and a later search asks again (a new car may appear later).
            return JobOutput(
                result={"vin": vin, "found": False, "photos": 0, "url": e.url},
                payload=None,
                message=NOT_FOUND_MESSAGE,
            )
        finally:
            ctx.close()

    return JobOutput(
        result={"vin": vin, "found": True, "photos": len(data.get("photos", []))},
        payload=data,
    )
