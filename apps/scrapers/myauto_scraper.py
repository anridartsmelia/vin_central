"""
myauto.ge listings collector.

Why a browser: myauto.ge serves its listing data as JSON, but that endpoint is
behind Cloudflare for plain HTTP clients (server-side curl/axios get a 403
"Just a moment..." challenge). A real Chromium loads the public site normally,
so we drive one with Playwright and read the listings from the page's own
origin. No stealth, no fingerprint spoofing — if Cloudflare ever shows an
interactive check, we pause and let a human clear it (same as the other
scrapers here).

Output: data/myauto_listings_<timestamp>.json
  { fetched_at, catalogue_total, pages, count, items: [ ...full records... ] }

Usage:
    python myauto_scraper.py                # incremental-ish: first 20 pages
    python myauto_scraper.py --pages 200    # deeper sweep
    python myauto_scraper.py --all          # everything (~3.8k pages, slow)
"""

import argparse
import json
import os
import sys
import time
from typing import Optional, Set
from datetime import datetime
from pathlib import Path

from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
# Override PROFILES_DIR to keep login sessions on a mounted volume.
PROFILE_DIR = Path(os.getenv("PROFILES_DIR", str(ROOT))) / ".pw-profile-myauto"

SITE_URL = "https://myauto.ge/ka"
API_PATH = "https://api2.myauto.ge/ka/products/?TypeID=0&Page={page}&SortOrder=1"

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/125.0.0.0 Safari/537.36"
)


def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def cloudflare_present(page) -> bool:
    try:
        title = (page.title() or "").lower()
    except Exception:
        return False
    if "just a moment" in title or "attention required" in title:
        return True
    try:
        return page.evaluate(
            "() => /verify you are human|checking your browser/i"
            ".test(document.body ? document.body.innerText : '')"
        )
    except Exception:
        return False


def wait_out_cloudflare(page, headless: bool, timeout_s: int = 120) -> None:
    """Cloudflare usually clears itself for a real browser. If it shows an
    interactive check, wait for a human — we never try to bypass it."""
    if not cloudflare_present(page):
        return
    log("Cloudflare check showing — waiting for it to clear...")
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        page.wait_for_timeout(2000)
        if not cloudflare_present(page):
            log("Cloudflare cleared.")
            page.wait_for_timeout(1000)
            return
    raise RuntimeError(
        "Cloudflare check did not clear. Re-run with HEADLESS=false and "
        "complete the check in the window."
    )


# Runs inside the page: fetch one API page from the site's own origin.
FETCH_JS = """
async (url) => {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) return { error: r.status };
  const j = await r.json();
  const d = j.data || {};
  return {
    items: d.items || [],
    total: (d.meta && d.meta.total) || 0,
    lastPage: (d.meta && d.meta.last_page) || 0,
  };
}
"""


def collect(page, max_pages: int, delay_ms: int, headless: bool, known: Optional[Set[int]] = None) -> dict:
    """Walk newest-first. When `known` (car_ids already in the DB) is given,
    stop as soon as a whole page contains nothing new — that means we've caught
    up and everything below is already stored."""
    items: list = []
    seen: set = set()
    total = 0
    last_page = 0
    pages_done = 0
    known = known or set()

    for page_no in range(1, max_pages + 1):
        url = API_PATH.format(page=page_no)
        try:
            res = page.evaluate(FETCH_JS, url)
        except Exception as e:
            log(f"page {page_no}: evaluate failed ({str(e)[:80]}) — retrying once")
            page.wait_for_timeout(3000)
            wait_out_cloudflare(page, headless)
            try:
                res = page.evaluate(FETCH_JS, url)
            except Exception as e2:
                log(f"page {page_no}: giving up ({str(e2)[:80]})")
                break

        if isinstance(res, dict) and res.get("error"):
            log(f"page {page_no}: HTTP {res['error']} — stopping")
            wait_out_cloudflare(page, headless)
            break

        batch = res.get("items") or []
        if not batch:
            log(f"page {page_no}: empty — end of catalogue")
            break

        total = res.get("total") or total
        last_page = res.get("lastPage") or last_page
        new_here = 0
        for it in batch:
            cid = it.get("car_id")
            if cid is None or cid in seen:
                continue
            seen.add(cid)
            if known and cid in known:
                continue  # already in the DB — skip it
            items.append(it)
            new_here += 1
        pages_done += 1

        if page_no == 1 or page_no % 10 == 0:
            log(f"page {page_no}/{min(max_pages, last_page or max_pages)} — {len(items)} new so far")

        # Incremental: a full page with nothing new means we've caught up.
        if known and new_here == 0:
            log(f"page {page_no}: all {len(batch)} already known — caught up, stopping.")
            break

        if last_page and page_no >= last_page:
            break
        page.wait_for_timeout(delay_ms)

    return {
        "source": "myauto.ge",
        "fetched_at": datetime.now().isoformat(timespec="seconds"),
        "catalogue_total": total,
        "last_page": last_page,
        "pages": pages_done,
        "count": len(items),
        "incremental": bool(known),
        "items": items,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pages", type=int, default=20, help="how many pages (30 listings each)")
    ap.add_argument("--all", action="store_true", help="sweep the whole catalogue")
    ap.add_argument("--delay", type=int, default=350, help="ms between pages")
    ap.add_argument("--known", type=str, default="", help="JSON file with car_ids already stored (enables incremental stop)")
    args = ap.parse_args()

    import os
    headless = os.getenv("HEADLESS", "true").strip().lower() == "true"
    max_pages = 4000 if args.all else max(1, args.pages)

    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE_DIR),
            headless=headless,
            viewport={"width": 1440, "height": 900},
            user_agent=USER_AGENT,
            locale="ka-GE",
        )
        page = context.pages[0] if context.pages else context.new_page()
        try:
            log("Opening myauto.ge...")
            page.goto(SITE_URL, wait_until="domcontentloaded")
            page.wait_for_timeout(2500)
            wait_out_cloudflare(page, headless)

            known = set()
            if args.known:
                try:
                    known = {int(x) for x in json.loads(Path(args.known).read_text())}
                    log(f"Incremental mode: {len(known)} listings already stored.")
                except Exception as e:
                    log(f"(could not read --known file: {e})")

            log(f"Collecting up to {max_pages} pages...")
            data = collect(page, max_pages, args.delay, headless, known)

            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            out = DATA_DIR / f"myauto_listings_{stamp}.json"
            out.write_text(json.dumps(data, ensure_ascii=False))
            log(
                f"Done. {data['count']} listings from {data['pages']} pages "
                f"(catalogue has {data['catalogue_total']}). -> {out}"
            )
            return 0
        except PWTimeout as e:
            log(f"Timeout: {e}")
            return 2
        except Exception as e:
            log(f"ERROR: {e}")
            return 3
        finally:
            context.close()


if __name__ == "__main__":
    sys.exit(main())
