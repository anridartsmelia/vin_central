"""A single queue worker: claim → run handler → report back.

One worker runs one job (one Chromium) at a time. Parallelism comes from
running several workers (see supervisor.py); the backend's claim endpoint
uses FOR UPDATE SKIP LOCKED, so concurrent workers never grab the same job,
and the enqueue side coalesces to one live job per source — so N workers
means up to N *different sources* scraping at once.
"""
from __future__ import annotations

import logging
import os
import random
import signal
import threading
import time
import traceback
from pathlib import Path

from .backend import BackendClient, BackendError
from .config import Settings
from .handlers import registry

log = logging.getLogger("vinworker.worker")


HEARTBEAT_INTERVAL_SECONDS = 30


class Worker:
    def __init__(self, cfg: Settings, stop: threading.Event = None,
                 write_heartbeat: bool = True):
        self.cfg = cfg
        self.backend = BackendClient(cfg)
        self.sources = registry()
        self.stop = stop if stop is not None else threading.Event()
        # In a pool the supervisor owns the heartbeat file — children must not
        # also write it, or they'd race on the same path.
        self.write_heartbeat = write_heartbeat

    # ------------------------------------------------------------ one job

    def process_one(self) -> bool:
        """Claim and run at most one job. Returns True if a job was processed."""
        job = self.backend.claim(self.cfg.worker_id)
        if not job:
            return False

        jid, source, args = job["id"], job["source"], job.get("args") or {}
        log.info("claimed job #%s (%s) args=%s", jid, source, args)
        self.backend.mark_running(jid, self.cfg.worker_id)

        try:
            handler = self.sources.get(source)
            if not handler:
                raise ValueError(f"no handler for source '{source}'")
            out = handler.run(args, self.cfg)
            self.backend.complete(jid, self.cfg.worker_id, ok=True, message="ok",
                                  result=out.result, payload=out.payload, source=source)
            log.info("job #%s done: %s", jid, out.result)
        except Exception as e:  # noqa: BLE001 — a job may fail for any reason
            log.error("job #%s FAILED: %s", jid, e)
            traceback.print_exc()
            try:
                self.backend.complete(jid, self.cfg.worker_id, ok=False, message=str(e))
            except BackendError as e2:
                log.error("could not report failure: %s", e2)
        return True

    # --------------------------------------------------------------- loop

    def run_forever(self) -> int:
        log.info("worker up — backend %s, poll %ss", self.cfg.backend_url, self.cfg.poll_seconds)
        if self.write_heartbeat:
            start_heartbeat(self.cfg.heartbeat, self.stop)
        while not self.stop.is_set():
            try:
                did = self.process_one()
            except BackendError as e:
                log.warning("%s", e)
                did = False
            if not did:
                # Jittered sleep so parallel workers don't poll in lockstep.
                self.stop.wait(self.cfg.poll_seconds * random.uniform(0.8, 1.2))
        log.info("worker stopped")
        return 0

    def run_once(self) -> int:
        """CronJob mode: process at most one job, then exit."""
        try:
            did = self.process_one()
        except BackendError as e:
            log.error("%s", e)
            return 1
        log.info("processed one job" if did else "queue empty — nothing to do")
        return 0


def start_heartbeat(path: str, stop: threading.Event) -> threading.Thread:
    """Touch `path` on a fixed interval, independent of job progress.

    Liveness must mean "the process is alive", not "the loop is idle" — a
    30-minute Copart scrape would otherwise look wedged and get the pod killed
    mid-job. Runs as a daemon so it never blocks shutdown.
    """
    def loop() -> None:
        while not stop.is_set():
            try:
                Path(path).write_text(str(int(time.time())))
            except OSError as e:  # a probe detail must never kill the worker
                log.debug("could not write heartbeat: %s", e)
            stop.wait(HEARTBEAT_INTERVAL_SECONDS)

    t = threading.Thread(target=loop, name="heartbeat", daemon=True)
    t.start()
    return t


def install_signal_handlers(stop: threading.Event) -> None:
    """SIGTERM/SIGINT → finish the current job, then exit the loop."""
    def _handle(signum, _frame):
        log.info("received %s — finishing current job, then exiting",
                 signal.Signals(signum).name)
        stop.set()

    signal.signal(signal.SIGTERM, _handle)
    signal.signal(signal.SIGINT, _handle)
