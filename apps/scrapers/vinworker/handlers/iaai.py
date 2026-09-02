"""IAAI — search-results CSV export via the standalone scraper script."""
from __future__ import annotations

from ..config import Settings
from . import JobOutput
from ._export import run_export_script


def run(args: dict, cfg: Settings) -> JobOutput:
    return run_export_script("iaai_scraper.py", "iaai_search_*.csv", cfg)
