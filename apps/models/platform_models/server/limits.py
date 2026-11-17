"""Per-class in-flight limits that answer 429 instead of queueing (plan section 4 (f), error-and-states.md code route_class_full).

One Python process runs the light routes on a threadpool behind one GIL. Letting requests queue there makes every request slow
together; the plan wants a fast, honest "busy" instead. Each route class (docs/contracts/route-policy.json defaults.classes) has a number
of requests allowed IN FLIGHT: light 16, heavy 4, ops 2. A request over the limit is answered at once with
429 route_class_full and a Retry-After; it never waits. The page's `busy` state then waits and retries on its own.

The limit counts requests, not threads, and is released in a `finally`, so a handler that raises or a client that disconnects cannot leak a slot.
Environment overrides (tests, tuning): LIMIT_LIGHT, LIMIT_HEAVY, LIMIT_OPS (positive integers).
"""
from __future__ import annotations

import os
import threading
from dataclasses import dataclass

DEFAULTS = {"light": 16, "heavy": 4, "ops": 2}
#: seconds a refused caller is told to wait (route-policy classes have timeouts of 8, 40 and 8 s; this is the retry hint, not the timeout)
RETRY_AFTER_S = {"light": 1, "heavy": 3, "ops": 2}


class RouteClassFull(Exception):
    def __init__(self, cls: str, limit: int):
        super().__init__(f"route class {cls} is at its limit of {limit} requests in flight")
        self.cls, self.limit, self.retry_after_s = cls, limit, RETRY_AFTER_S.get(cls, 2)


@dataclass
class _Slot:
    limit: int
    in_flight: int = 0
    refused: int = 0
    peak: int = 0


class ClassLimiter:
    """Non-blocking counters per class. `acquire` returns a token for `release`, or raises RouteClassFull."""

    def __init__(self, limits: dict[str, int] | None = None):
        lim = dict(DEFAULTS)
        lim.update(limits or {})
        self._slots = {k: _Slot(int(v)) for k, v in lim.items()}
        self._lock = threading.Lock()

    @classmethod
    def from_env(cls, environ=None) -> "ClassLimiter":
        env = os.environ if environ is None else environ
        out: dict[str, int] = {}
        for name in DEFAULTS:
            raw = env.get(f"LIMIT_{name.upper()}")
            if raw:
                try:
                    v = int(raw)
                except ValueError:
                    raise ValueError(f"LIMIT_{name.upper()} must be an integer") from None
                if v < 1:
                    raise ValueError(f"LIMIT_{name.upper()} must be at least 1")
                out[name] = v
        return cls(out)

    def acquire(self, cls: str) -> str:
        slot = self._slots.get(cls)
        if slot is None:      # an unknown class is treated as the strictest known one rather than as unlimited
            slot = self._slots["ops"]
            cls = "ops"
        with self._lock:
            if slot.in_flight >= slot.limit:
                slot.refused += 1
                raise RouteClassFull(cls, slot.limit)
            slot.in_flight += 1
            slot.peak = max(slot.peak, slot.in_flight)
        return cls

    def release(self, token: str) -> None:
        slot = self._slots.get(token)
        if slot is None:
            return
        with self._lock:
            if slot.in_flight > 0:
                slot.in_flight -= 1

    def snapshot(self) -> dict[str, dict[str, int]]:
        with self._lock:
            return {k: {"limit": s.limit, "in_flight": s.in_flight, "peak": s.peak, "refused": s.refused} for k, s in self._slots.items()}


#: the process-wide limiter (app.py replaces it from the environment at startup)
LIMITER = ClassLimiter()
