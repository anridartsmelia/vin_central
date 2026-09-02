"""Supervisor: N worker processes in parallel, restarted if they crash.

Each worker is its own OS process (its own Chromium, its own crash domain).
The parent forwards SIGTERM/SIGINT to the children and gives them a grace
period to finish the job in hand; anything a killed worker leaves behind is
reaped server-side by the backend's stale-job cron.
"""
from __future__ import annotations

import logging
import multiprocessing as mp
import signal
import threading
import time
from typing import Dict, Optional

from . import log as logmod
from .config import Settings
from .scheduler import LocalScheduler

log = logging.getLogger("vinworker.supervisor")

RESTART_DELAY_SECONDS = 5
SHUTDOWN_GRACE_SECONDS = 60


def _worker_entry(cfg: Settings) -> None:
    """Child-process entry point (must be a module-level function)."""
    from .worker import Worker, install_signal_handlers

    logmod.setup(cfg.worker_id)
    stop = threading.Event()
    install_signal_handlers(stop)
    # The supervisor owns the heartbeat file in pool mode.
    Worker(cfg, stop, write_heartbeat=False).run_forever()


class Supervisor:
    def __init__(self, cfg: Settings):
        self.cfg = cfg
        self.stopping = False
        self.procs: Dict[int, mp.Process] = {}  # worker index -> process
        self.scheduler: Optional[LocalScheduler] = None

    def _spawn(self, index: int) -> None:
        p = mp.Process(
            target=_worker_entry,
            args=(self.cfg.for_worker(index),),
            name=f"worker-{index}",
            daemon=False,
        )
        p.start()
        self.procs[index] = p
        log.info("started worker %s/%s (pid %s)", index, self.cfg.workers, p.pid)

    def _shutdown(self, signum, _frame) -> None:
        if self.stopping:
            return
        self.stopping = True
        log.info("received %s — asking %s worker(s) to finish up",
                 signal.Signals(signum).name, len(self.procs))
        for p in self.procs.values():
            if p.is_alive() and p.pid:
                p.terminate()  # workers trap SIGTERM and exit after the current job

    def run(self) -> int:
        signal.signal(signal.SIGTERM, self._shutdown)
        signal.signal(signal.SIGINT, self._shutdown)

        for i in range(1, self.cfg.workers + 1):
            self._spawn(i)

        if self.cfg.schedules:
            self.scheduler = LocalScheduler(self.cfg)
            self.scheduler.start()

        # The supervisor is the pool's liveness signal: it beats while it is
        # still monitoring and restarting children.
        from .worker import start_heartbeat
        beat_stop = threading.Event()
        start_heartbeat(self.cfg.heartbeat, beat_stop)

        # Monitor: restart crashed workers until we are asked to stop.
        while not self.stopping:
            time.sleep(1)
            for i, p in list(self.procs.items()):
                if not p.is_alive() and not self.stopping:
                    log.warning("worker %s (pid %s) exited with code %s — restarting in %ss",
                                i, p.pid, p.exitcode, RESTART_DELAY_SECONDS)
                    time.sleep(RESTART_DELAY_SECONDS)
                    self._spawn(i)

        # Graceful drain, then force-kill stragglers.
        deadline = time.time() + SHUTDOWN_GRACE_SECONDS
        for p in self.procs.values():
            p.join(timeout=max(0.0, deadline - time.time()))
        for p in self.procs.values():
            if p.is_alive():
                log.warning("worker pid %s did not stop within %ss — killing",
                            p.pid, SHUTDOWN_GRACE_SECONDS)
                p.kill()
                p.join()
        beat_stop.set()
        if self.scheduler:
            self.scheduler.stop()
        log.info("all workers stopped")
        return 0
