"""Local interval scheduler (optional).

The backend already has admin-editable schedules (Admin → Workers) dispatched
by its own cron — that is the primary mechanism. This local scheduler exists
for standalone operator machines that should enqueue on a fixed cadence even
when nobody touches the admin UI, e.g.:

    vinworker start --workers 2 --schedule "myauto=60,copart=1440"

It only ENQUEUES via the backend (never runs scrapes directly), and the
backend coalesces to one live job per source — so a local schedule and a
backend schedule can coexist without duplicating work.
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Dict

from .backend import BackendClient, BackendError
from .config import Settings

log = logging.getLogger("vinworker.scheduler")

TICK_SECONDS = 30


def parse_spec(spec: str) -> Dict[str, int]:
    """'myauto=60, copart=1440' -> {'myauto': 60, 'copart': 1440} (minutes)."""
    out: Dict[str, int] = {}
    for part in filter(None, (p.strip() for p in spec.split(","))):
        source, _, minutes = part.partition("=")
        if not minutes:
            raise ValueError(f"bad schedule entry '{part}' — expected source=minutes")
        m = int(minutes)
        if m < 1:
            raise ValueError(f"bad schedule entry '{part}' — minutes must be >= 1")
        out[source.strip()] = m
    return out


class LocalScheduler(threading.Thread):
    def __init__(self, cfg: Settings):
        super().__init__(name="scheduler", daemon=True)
        self.cfg = cfg
        self.backend = BackendClient(cfg)
        self.intervals = parse_spec(cfg.schedules)
        self.last_enqueued: Dict[str, float] = {}
        self._stop = threading.Event()

    def run(self) -> None:
        log.info("local scheduler up: %s",
                 ", ".join(f"{s} every {m} min" for s, m in self.intervals.items()))
        while not self._stop.is_set():
            now = time.time()
            for source, minutes in self.intervals.items():
                if now - self.last_enqueued.get(source, 0.0) < minutes * 60:
                    continue
                try:
                    res = self.backend.enqueue(source, {}, requested_by="local-scheduler")
                    if res.get("enqueued"):
                        log.info("scheduled %s job #%s", source, res["job"]["id"])
                    # Coalesced ("already pending/running") still counts as done
                    # for this interval — do not hammer every tick.
                    self.last_enqueued[source] = now
                except BackendError as e:
                    log.warning("could not schedule %s: %s", source, e)
            self._stop.wait(TICK_SECONDS)

    def stop(self) -> None:
        self._stop.set()
