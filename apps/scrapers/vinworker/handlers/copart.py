"""Copart — full inventory CSV export via the standalone scraper script."""
from __future__ import annotations

from ..config import Settings
from . import JobOutput
from ._export import run_export_script


def run(args: dict, cfg: Settings) -> JobOutput:
    return run_export_script("scraper.py", "copart_inventory_*.csv", cfg)
