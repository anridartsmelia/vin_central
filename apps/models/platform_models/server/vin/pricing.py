"""Pricing one car through the library, off the request thread, and the seam the compute path plugs into (ported from vinoracle/prices.py).

What the Oracle did and this keeps: the car is built by the library's own `estimate.car_from_profile` from the profile already resolved (the function Demand Lab's own
`resolve` uses), so both read the odometer and spell the model one way; no bid policy is passed, so `estimate` uses maxbid's defaults, which are also the defaults of
`/m/lab/vinprice`; a fit that is not cached is never made inside a lookup (`inline=False`): the target answers 'warming' and one background thread fits.

What changed, because docs/contracts/jobs-202.md says so:

  * `warming` is a STATE, not a verdict. When a target is warming the outcome is `warming` and the router answers 202; the Oracle's headline "Prices are still being
    prepared" is gone from the vocabulary. Same for a pool that is full or a pricing that did not finish in time: `busy` (503 busy with Retry-After). The page never
    reads "cannot value" because of load. `refused` is the library saying no about the CAR (no model known, not a passenger car): that is a stable reason, a verdict.
  * `as_of` is passed (the Oracle always priced for today). It is a date the router validated with the library's `check_as_of`.
  * An unexpected exception is `error`, answered 500 internal_error with the cause only in the log. The Oracle turned it into "We cannot value this car: <exception text>".

THE SEAM. `PRICER` is the object the router calls: `PRICER.price(car, repair=..., as_of=...) -> Priced`. Today it is the `InlinePricer` below (a pool of the Oracle's size
and its limits). The compute path replaces it with one that reads and writes `models.estimate_cache`, enqueues `ops.job` rows and waits on LISTEN/NOTIFY, answering `pending` with a
job id; `set_pricer()` is the whole integration. Neither the router nor the compute path needs anything else from this file.
"""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any, Protocol

from . import config

#: INTEGRATION: who is asking, for a pricer that queues a job (compute/vin_pricer.py): (request id, e-mail, the browser's result URL). The router sets it just
#: before it prices; the endpoint runs in one worker thread, so the value is seen by the pricer called in the same function. The inline pricer ignores it.
CALLER: ContextVar[tuple[str | None, str | None, str | None]] = ContextVar("vin_pricing_caller", default=(None, None, None))


@dataclass
class Priced:
    status: str                          # ok | refused | warming | pending | busy | error
    car: dict | None = None
    estimate: dict | None = None
    why: str | None = None               # refused: the stable reason about the car. error/busy: for the log only.
    seconds: float = 0.0
    reason_code: str | None = None       # warming: fits_loading | store_loading | pointer_swapping
    job_id: str | None = None            # pending: ops.v_jobs_api.public_id
    retry_after_s: int | None = None
    # pending only (jobs-202.md section 4): what the 202 body says about the job
    kind: str | None = None              # ops.job.kind, default price.estimate
    queue: str | None = None             # estimate | batch | gpu, default estimate
    eta_s: int | None = None
    queue_position: int | None = None


class Pricer(Protocol):
    def price(self, car: dict, *, repair: float | None, as_of: Any) -> Priced: ...


def _estimate_mod():
    from demandlab.vinprice import estimate
    return estimate


def build_car(profile_dict: dict, overrides: dict | None = None) -> dict:
    """The car dict `estimate` takes: `estimate.car_from_profile` on this profile. `overrides` (mileage_km, year) win over what vin-central recorded."""
    ov = {k: v for k, v in (overrides or {}).items() if v not in (None, "")}
    return _estimate_mod().car_from_profile(profile_dict, ov)


def check_as_of(as_of: str | None):
    """The library's own rule for a date a page may price for. Returns a pandas Timestamp; raises ValueError saying why not (the router maps the text)."""
    return _estimate_mod().check_as_of(as_of)


def is_warming(est: dict | None) -> bool:
    return bool(est) and bool(est.get("warming") or any((t or {}).get("warming") for t in (est.get("targets") or {}).values()))


class InlinePricer:
    """A pool of threads that run `estimate.estimate`, with the Oracle's limits (2 workers, 4 pending, 30 s) and the contract's states."""

    def __init__(self, workers: int | None = None, max_pending: int | None = None, timeout_s: float | None = None):
        s = config.get()
        self.max_pending = max_pending or s.price_max_pending
        self.timeout_s = timeout_s or s.price_timeout_s
        self._pool = ThreadPoolExecutor(max_workers=workers or s.price_workers, thread_name_prefix="vinprice")
        self._pending = 0
        self._lock = threading.Lock()

    def _call(self, car: dict, repair: float | None, as_of: Any) -> dict:
        return _estimate_mod().estimate(car, as_of=as_of, repair=repair, inline=False)

    def _submit(self, car, repair, as_of):
        """The pricing job, or None when `max_pending` jobs are already in the pool."""
        with self._lock:
            if self._pending >= self.max_pending:
                return None
            self._pending += 1

        def release(_fut):
            with self._lock:
                self._pending -= 1
        # A done-callback, not a finally in the job: a job cancelled before it started never runs, and would otherwise hold its place for good.
        fut = self._pool.submit(self._call, car, repair, as_of)
        fut.add_done_callback(release)
        return fut

    @property
    def pending(self) -> int:
        return self._pending

    def price(self, car: dict, *, repair: float | None, as_of: Any) -> Priced:
        t0 = time.monotonic()

        def took() -> float:
            return round(time.monotonic() - t0, 2)

        refused = (car.get("resolution") or {}).get("refused")
        if refused:
            return Priced("refused", car=car, why=str(refused), seconds=took())
        fut = self._submit(car, repair, as_of)
        if fut is None:
            return Priced("busy", car=car, why=f"the pricing pool already has {self.max_pending} cars waiting", seconds=took(), retry_after_s=3)
        try:
            est = fut.result(timeout=self.timeout_s)
        except FutureTimeout:
            fut.cancel()          # a job nobody waits for must not START later; one already running finishes and warms the library's caches
            return Priced("busy", car=car, why=f"pricing did not finish within {self.timeout_s:.0f} s", seconds=took(), retry_after_s=5)
        except Exception as e:  # noqa: BLE001
            return Priced("error", car=car, why=f"{type(e).__name__}: {e}", seconds=took())
        if is_warming(est):
            return Priced("warming", car=car, estimate=est, seconds=took(), reason_code="fits_loading", retry_after_s=3)
        return Priced("ok", car=car, estimate=est, seconds=took())


_PRICER: Pricer | None = None
_LOCK = threading.Lock()


def pricer() -> Pricer:
    global _PRICER
    if _PRICER is None:
        with _LOCK:
            if _PRICER is None:
                _PRICER = InlinePricer()
    return _PRICER


def set_pricer(p: Pricer | None) -> None:
    """The compute path installs itself here; tests install a fake. None restores the inline pricer on next use."""
    global _PRICER
    with _LOCK:
        _PRICER = p
