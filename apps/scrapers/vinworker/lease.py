"""The lease a worker holds on a claimed job, and the thread that keeps it alive.

A job is LEASED, not owned: the backend gives it to one worker for `leaseSeconds` and takes it back (requeues it,
counting an attempt) when the lease runs out without a heartbeat. So a worker that dies mid-scrape loses nothing but
time, and a worker that was merely slow cannot overwrite the result of the worker that took over.

This module keeps the worker's side of that bargain without touching the handlers (they block for minutes inside
Playwright or a subprocess): a daemon thread posts a heartbeat every `heartbeat_seconds` while the handler runs, and
records three things the worker loop checks once the handler returns:

  lost       the backend said the lease is gone (409/410): another worker may own the job now, so this one must
             not report a result for it
  cancel     an administrator cancelled the job: the handler cannot be interrupted, but its result is discarded
  supported  False when the backend has no heartbeat route (an old one): the lease then runs on its own clock

Network trouble (backend restarting, VPN drop) is NOT loss: the beat is retried on the next tick and the backend
decides, at the next successful call, whether the lease survived.
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Callable, Optional

from .backend import BackendClient, BackendError

log = logging.getLogger("vinworker.lease")


@dataclass(frozen=True)
class Lease:
    """What the backend granted with a claim. All fields optional: an old backend grants none."""
    token: Optional[str] = None
    expires_at: Optional[str] = None   # ISO-8601 as sent; informational
    seconds: Optional[int] = None

    @property
    def held(self) -> bool:
        return bool(self.token)

    @classmethod
    def from_job(cls, job: dict) -> "Lease":
        token = job.get("leaseToken") or job.get("lease_token")
        secs = job.get("leaseSeconds") or job.get("lease_seconds")
        try:
            secs = int(secs) if secs is not None else None
        except (TypeError, ValueError):
            secs = None
        return cls(token=str(token) if token else None,
                   expires_at=job.get("leaseExpiresAt") or job.get("lease_expires_at"),
                   seconds=secs)


class LeaseKeeper(threading.Thread):
    """Heartbeat a lease until `finish()`. One keeper per running job; it owns its own HTTP session."""

    def __init__(self, backend: BackendClient, job_id: int, worker_id: str, lease: Lease,
                 extend_seconds: int, interval: float,
                 clock: Callable[[], float] = time.monotonic):
        super().__init__(name=f"lease-{job_id}", daemon=True)
        self._backend = backend
        self._job_id = job_id
        self._worker_id = worker_id
        self._lease = lease
        self._extend = extend_seconds
        self._interval = interval
        self._clock = clock
        self._started_at = clock()
        self._stop_evt = threading.Event()
        self.lost = threading.Event()
        self.cancel = threading.Event()
        self.supported = True
        self.beats = 0          # heartbeats the backend accepted
        self.failures = 0       # heartbeats that did not get an answer (network, 5xx)
        self.expires_at = lease.expires_at

    def run(self) -> None:
        if not self._lease.held:
            return
        while not self._stop_evt.wait(self._interval):
            if not self._beat():
                return

    def _beat(self) -> bool:
        """One heartbeat. Returns False when the keeper should stop (lease lost, or no such route)."""
        try:
            out = self._backend.heartbeat(
                self._job_id, self._worker_id, self._lease.token or "", self._extend,
                progress={"phase": "running", "elapsedSeconds": int(self._clock() - self._started_at)})
        except BackendError as e:
            if e.lease_lost:
                log.error("job #%s: the backend no longer recognises this worker's lease (%s) — the result will "
                          "be discarded", self._job_id, e)
                self.lost.set()
                return False
            if e.unsupported:
                log.info("job #%s: the backend has no heartbeat route (%s) — the lease runs on its own clock",
                         self._job_id, e)
                self.supported = False
                return False
            self.failures += 1
            log.warning("job #%s: heartbeat not delivered (%s); retrying in %ss", self._job_id, e, self._interval)
            return True
        cancelled = bool(out.get("cancelRequested"))
        if cancelled and not self.cancel.is_set():
            log.warning("job #%s: cancellation requested — the scrape cannot be interrupted; its result "
                        "will be discarded", self._job_id)
            self.cancel.set()
        if out.get("ok") is False:
            if cancelled:
                return False   # the lease is no longer extended once a cancel is pending; nothing left to keep alive
            log.error("job #%s: heartbeat refused (ok=false) — the lease is lost, the result will be discarded",
                      self._job_id)
            self.lost.set()
            return False
        self.beats += 1
        self.failures = 0
        self.expires_at = out.get("leaseExpiresAt") or self.expires_at
        return True

    def finish(self) -> None:
        """Stop beating and wait for the thread (it never blocks longer than one HTTP timeout)."""
        self._stop_evt.set()
        if self.is_alive():
            self.join(timeout=25)
