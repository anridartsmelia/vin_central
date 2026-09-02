"""myauto.ge — incremental listing scrape in a real (persistent) browser."""
from __future__ import annotations

import logging

from ..backend import BackendClient, BackendError
from ..config import Settings
from . import JobOutput

log = logging.getLogger("vinworker.myauto")


def run(args: dict, cfg: Settings) -> JobOutput:
    from myauto_scraper import PROFILE_DIR, SITE_URL, USER_AGENT, collect, wait_out_cloudflare
    from playwright.sync_api import sync_playwright

    max_pages = int(args.get("maxPages", 40))
    known = set(int(x) for x in args.get("knownIds", []) or [])
    if not known:
        # Jobs don't carry the id list (it can be 100k+ rows) — ask the
        # backend for what it already stores so the walk can stop early.
        try:
            known = set(int(x) for x in BackendClient(cfg).known_ids("myauto"))
            log.info("known ids from backend: %s", len(known))
        except BackendError as e:
            log.warning("could not fetch known ids (%s) — scraping without early-stop", e)

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE_DIR), headless=cfg.headless,
            viewport={"width": 1440, "height": 900}, user_agent=USER_AGENT, locale="ka-GE",
        )
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        try:
            page.goto(SITE_URL, wait_until="domcontentloaded")
            page.wait_for_timeout(2500)
            wait_out_cloudflare(page, cfg.headless)
            data = collect(page, max_pages, 350, cfg.headless, known)
        finally:
            ctx.close()

    return JobOutput(
        result={"pages": data["pages"], "count": data["count"],
                "catalogueTotal": data["catalogue_total"]},
        payload={"items": data["items"]},
    )
