"""Logging: one line per event, worker id in every line, stdout only.

Containers and `kubectl logs` are the log sink — no files, no handlers to
rotate. Format matches the old flat worker: `[HH:MM:SS] [worker-id] msg`.
"""
from __future__ import annotations

import logging
import sys


def setup(worker_id: str, level: int = logging.INFO) -> logging.Logger:
    root = logging.getLogger()
    for h in list(root.handlers):  # re-init safe (supervisor + child procs)
        root.removeHandler(h)
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(
        logging.Formatter(f"[%(asctime)s] [{worker_id}] %(message)s", datefmt="%H:%M:%S")
    )
    root.addHandler(handler)
    root.setLevel(level)
    return logging.getLogger("vinworker")
