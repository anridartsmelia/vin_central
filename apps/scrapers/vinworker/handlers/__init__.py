"""Source registry: one handler per scrape source.

A handler is `run(args, cfg) -> JobOutput`. `result` is the small summary
stored on the job row; `payload` is what the backend ingests into the DB
(None: nothing to ingest). `message` is the job's one-line outcome; None
means "ok". Names must match the backend's SCRAPE_SOURCES.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Optional

from ..config import Settings


@dataclass
class JobOutput:
    result: dict = field(default_factory=dict)
    payload: Any = None
    message: Optional[str] = None


@dataclass(frozen=True)
class Source:
    name: str
    description: str
    run: Callable[[dict, Settings], JobOutput]


def registry() -> Dict[str, Source]:
    # Imported lazily so `vinworker --help` etc. never load Playwright.
    from . import autohelperbot, copart, iaai, myauto

    sources = [
        Source("myauto", "myauto.ge listings (incremental, real browser)", myauto.run),
        Source("copart", "Copart inventory CSV export", copart.run),
        Source("iaai", "IAAI search CSV export", iaai.run),
        Source("autohelperbot", "per-VIN detail page (needs office VPN)", autohelperbot.run),
    ]
    return {s.name: s for s in sources}
