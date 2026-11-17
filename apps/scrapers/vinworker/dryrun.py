"""Dry-run mode: claim, lease, heartbeat and complete jobs WITHOUT scraping anything.

Stage has no scraper credentials (and must not browse the real sites), but the queue protocol still has to be
exercised end to end: capability filter, lease, heartbeat, completion. A dry-run worker does all of that and swaps
only the handler: no browser, no subprocess, no network beyond the backend, no payload (so nothing is ingested).

Because a dry run completes REAL queue rows as successes, config.check_dry_run_target refuses to start one against
anything but a loopback backend on a non-live port. The result it stores says so (`dryRun: true`).
"""
from __future__ import annotations

import time
from typing import Dict

from .capabilities import SOURCES
from .config import Settings
from .handlers import JobOutput, Source


def _make(name: str) -> Source:
    def run(args: dict, cfg: Settings) -> JobOutput:
        if cfg.dry_run_seconds > 0:
            time.sleep(cfg.dry_run_seconds)  # long enough for the lease heartbeat to fire, when a test wants it
        return JobOutput(result={"dryRun": True, "source": name, "argKeys": sorted(args or {})}, payload=None)

    return Source(name, f"{name} (dry run: nothing is scraped)", run)


def registry() -> Dict[str, Source]:
    return {s: _make(s) for s in SOURCES}
