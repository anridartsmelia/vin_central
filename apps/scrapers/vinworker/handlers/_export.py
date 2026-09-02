"""Shared runner for the CSV-export scrapers (Copart, IAAI).

Those scrapers are standalone Playwright scripts that drive a real login +
export flow and drop a CSV into data/. We run them as subprocesses (isolated
Chromium, own crash domain), then parse the newest CSV they produced.
"""
from __future__ import annotations

import csv
import glob
import os
import subprocess
import sys

from ..config import Settings
from . import JobOutput

SCRIPT_TIMEOUT_SECONDS = 1800


def run_export_script(script: str, csv_pattern: str, cfg: Settings) -> JobOutput:
    pattern = os.path.join(cfg.data_dir, csv_pattern)
    before = set(glob.glob(pattern))

    proc = subprocess.run(
        [sys.executable, os.path.join(cfg.home, script)],
        cwd=cfg.home, capture_output=True, text=True, timeout=SCRIPT_TIMEOUT_SECONDS,
        env={**os.environ, "HEADLESS": "true" if cfg.headless else "false"},
    )
    if proc.returncode != 0:
        raise RuntimeError(f"{script} exited {proc.returncode}: {proc.stdout[-300:]}")

    new = sorted(set(glob.glob(pattern)) - before)
    if not new:
        raise RuntimeError(f"{script} produced no CSV")

    with open(new[-1], newline="", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    return JobOutput(
        result={"file": os.path.basename(new[-1]), "rows": len(rows)},
        payload={"rows": rows},
    )
