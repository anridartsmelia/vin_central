"""A single queue worker: claim → run handler → report back.

One worker runs one job (one Chromium) at a time. Parallelism comes from
running several workers (see supervisor.py); the backend's claim endpoint
uses FOR UPDATE SKIP LOCKED, so concurrent workers never grab the same job,
and the enqueue side coalesces to one live job per source — so N workers
means up to N *different sources* scraping at once.

Every claim carries the worker's id and capabilities (capabilities.py), the backend hands out only jobs
the worker may do, and a claimed job comes with a lease that a heartbeat thread keeps alive while the handler
runs (lease.py). A job the worker cannot do is handed back unrun. See CAPABILITIES.md.
"""
from __future__ import annotations

import logging
import random
import signal
import threading
import time
import traceback
from pathlib import Path

from .backend import BackendClient, BackendError
from .capabilities import missing_for
from .config import Settings
from .dryrun import registry as dryrun_registry
from .handlers import registry
from .lease import Lease, LeaseKeeper

log = logging.getLogger("vinworker.worker")


HEARTBEAT_INTERVAL_SECONDS = 30


class Worker:
    def __init__(self, cfg: Settings, stop: threading.Event = None,
                 write_heartbeat: bool = True):
        self.cfg = cfg
        self.backend = BackendClient(cfg)
        # Dry run swaps the handlers only (no browser, no subprocess, no payload); the claim, lease and
        # completion protocol below is the same code path.
        self.sources = dryrun_registry() if cfg.dry_run else registry()
        self.stop = stop if stop is not None else threading.Event()
        # In a pool the supervisor owns the heartbeat file — children must not
        # also write it, or they'd race on the same path.
        self.write_heartbeat = write_heartbeat

    # ------------------------------------------------------------ one job

    def process_one(self) -> bool:
        """Claim and run at most one job. Returns True if a job was processed.

        The claim carries this worker's id and capabilities; the backend decides eligibility. The worker checks
        again (capabilities.missing_for): a job it cannot do is handed back unrun, never started.
        """
        cfg = self.cfg
        wid = cfg.worker_id
        job = self.backend.claim(wid, cfg.capabilities, cfg.lease_seconds, cfg.queue)
        if not job:
            return False

        jid, source, args = job["id"], job["source"], job.get("args") or {}
        lease = Lease.from_job(job)
        log.info("claimed job #%s (%s) args=%s%s", jid, source, args,
                 " lease held" if lease.held else " (no lease granted: legacy backend)")

        missing = missing_for(job, cfg.capabilities)
        if missing:
            released = self.backend.release(jid, wid, lease.token, f"worker lacks {', '.join(missing)}")
            log.error("job #%s (%s) needs %s, which this worker does not advertise — refused, not run (%s)",
                      jid, source, ", ".join(missing),
                      "handed back" if released else "could not be handed back; its lease will run out")
            return False  # not processed: the loop sleeps before it polls again

        try:
            self.backend.mark_running(jid, wid, lease.token)
        except BackendError as e:
            if e.lease_lost:
                log.error("job #%s: lost before it started (%s)", jid, e)
                return True
            raise

        keeper = None
        if lease.held:
            keeper = LeaseKeeper(BackendClient(cfg), jid, wid, lease, cfg.lease_seconds, cfg.heartbeat_seconds)
            keeper.start()

        out = None
        failure = None
        try:
            handler = self.sources.get(source)
            if not handler:
                raise ValueError(f"no handler for source '{source}'")
            out = handler.run(args, cfg)
        except Exception as e:  # noqa: BLE001 — a job may fail for any reason
            failure = e
            log.error("job #%s FAILED: %s", jid, e)
            traceback.print_exc()
        finally:
            if keeper:
                keeper.finish()

        # The handler cannot be interrupted, so what the lease learned while it ran is applied now.
        if keeper and keeper.lost.is_set():
            log.error("job #%s: the lease was lost while the handler ran — result discarded, not reported", jid)
            return True
        if keeper and keeper.cancel.is_set():
            self._report(jid, lease, ok=False, message="cancelled while running; result discarded")
            return True

        if failure is None:
            try:
                self.backend.complete(jid, wid, ok=True,
                                      message=(out.message or "ok") if not cfg.dry_run else "dry run: nothing scraped",
                                      result=out.result, payload=out.payload, source=source, lease_token=lease.token)
                log.info("job #%s done: %s", jid, out.result)
                return True
            except BackendError as e:
                if e.lease_lost:
                    log.error("job #%s: lease lost at completion (%s) — result not accepted", jid, e)
                    return True
                # e.g. the backend's ingest rejected the payload: report that as the job's failure
                log.error("job #%s FAILED while reporting: %s", jid, e)
                failure = e
        self._report(jid, lease, ok=False, message=str(failure))
        return True

    def _report(self, jid: int, lease: Lease, ok: bool, message: str) -> None:
        try:
            self.backend.complete(jid, self.cfg.worker_id, ok=ok, message=message, lease_token=lease.token)
        except BackendError as e:
            log.error("could not report %s: %s", "result" if ok else "failure", e)

    # --------------------------------------------------------------- loop

    def run_forever(self) -> int:
        log.info("worker up — backend %s, poll %ss, auth %s, capabilities %s%s", self.cfg.backend_url,
                 self.cfg.poll_seconds, self.cfg.auth_scheme, ",".join(self.cfg.capabilities) or "(none)",
                 ", DRY RUN (nothing is scraped)" if self.cfg.dry_run else "")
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
        log.info("worker once — backend %s, auth %s, capabilities %s%s", self.cfg.backend_url,
                 self.cfg.auth_scheme, ",".join(self.cfg.capabilities) or "(none)",
                 ", DRY RUN (nothing is scraped)" if self.cfg.dry_run else "")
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
