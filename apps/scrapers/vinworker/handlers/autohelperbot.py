"""AutoHelperBot — one VIN's detail page (login required, office VPN)."""
from __future__ import annotations

import os

from ..config import Settings
from . import JobOutput


def run(args: dict, cfg: Settings) -> JobOutput:
    from autohelperbot_scraper import PROFILE_DIR, USER_AGENT, do_login, search_and_scrape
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
        finally:
            ctx.close()

    return JobOutput(
        result={"vin": vin, "photos": len(data.get("photos", []))},
        payload=data,
    )
