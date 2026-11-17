"""The compute path for /m/vin/** (INTEGRATION): the pricing seam (`pricing.set_pricer`) filled with the cache, queue and wait.

Why this file exists. The VIN router prices a car through `pricing.pricer().price(car, repair=, as_of=)`, an inline thread pool whose fit that is not in the
process answers `warming` forever once the compute path has replaced the library's background warm-up with a no-op (compute.install). The compute path served only the two
Lab routes. Neither package owned the join; this module is the join, and nothing else: it holds no logic of its own that the two do not already have.

What it does, for one car: the SAME cache key construction K as `/m/lab/vinprice` with its default bid policy and lang en (when both routes resolve the same car, one
price, one job, one cache row serve both), then exactly the flow of compute/routes.py:

    cache hit                                   -> Priced ok (the stored estimate)
    no estimate worker holds the champion fits  -> Priced warming (the warm job's id when one exists); never a price
    else enqueue price.estimate (dedupe K), wait up to WAIT_S on LISTEN ops_job_done
        the row appears                         -> Priced ok
        the job failed (retryable code)         -> Priced busy; any other failure -> Priced error (500, the cause only in the log)
        the job refused the as_of               -> the same 422 the API would have said (ApiError)
        still running after WAIT_S              -> Priced pending (job_id, eta_s, queue_position): the router answers 202

The caller's request id, e-mail and result URL reach the job through `pricing.CALLER` (a context variable the router sets just before it prices), so the job row
carries who asked and Nest can say `result_url` once it has succeeded. The worker needs no change: it prices from `inputs` alone.
"""
from __future__ import annotations

import time
from typing import Any

from .. import hotswap
from .. import logging as plog
from ..vin import pricing
from ..vin.pricing import Priced
from . import keys, routes, store

_RETRYABLE = ("fits_loading", "store_unavailable", "lease_expired", "pointer_moved", "cancelled_by_admin")


def _day(as_of: Any) -> str:
    """YYYY-MM-DD of the Timestamp (or string) the router validated."""
    d = getattr(as_of, "date", None)
    return d().isoformat() if callable(d) else str(as_of)[:10]


def _default_policy() -> dict:
    mb = routes._api().maxbid_mod            # the library's own defaults: the ones /m/lab/vinprice uses when the caller sends none
    return {"capital_rate": mb.DEFAULT_CAPITAL_RATE, "margin_pct": mb.DEFAULT_MARGIN_PCT, "risk_factor": mb.DEFAULT_RISK_FACTOR,
            "repair_contingency": mb.DEFAULT_REPAIR_CONTINGENCY, "carry_in_bid": bool(mb.DEFAULT_CARRY_IN_BID)}


class ComputePricer:
    def price(self, car: dict, *, repair: float | None, as_of: Any) -> Priced:
        t0 = time.monotonic()

        def took() -> float:
            return round(time.monotonic() - t0, 2)

        refused = (car.get("resolution") or {}).get("refused")
        if refused:
            return Priced("refused", car=car, why=str(refused), seconds=took())
        rid, who, url = pricing.CALLER.get()
        as_of_s = _day(as_of)
        car_n = keys.drop_unused_bid(keys.normalize(car))
        policy = _default_policy()
        store.WAITER.start()
        for attempt in (0, 1):
            target = hotswap.HOLDER.target
            if target is None:
                return Priced("busy", car=car, why="no serving target", seconds=took(), retry_after_s=3)
            set_id = target.set_id
            inp = keys.inputs(car=car_n, as_of=as_of_s, repair=repair, policy=policy, lang="en", snapshot_set_id=set_id,
                              fit_version=routes.STATE["fit_version"], code_stamp=routes.STATE["code_stamp"])
            key = keys.key_of(inp)
            with store.POOL.conn() as conn:
                hit = store.cache_get(conn, key, set_id)
                if hit is not None:
                    return Priced("ok", car=car, estimate=hit, seconds=took())
                fs = store.fits_state(conn, set_id)
                if not fs.ready and fs.reason in store.STUCK_REASONS:
                    raise routes.stuck_error(fs, set_id, rid)
                if not fs.ready:
                    reason = "pointer_swapping" if fs.reason == "set_mismatch" else "fits_loading"
                    warm = keys.public_job_id(fs.warm_job) if fs.warm_job is not None else None
                    plog.event("compute_warming", rid=rid, reason=reason, workers=fs.workers, warm_job=warm, route="vin")
                    return Priced("warming", car=car, seconds=took(), reason_code=reason, job_id=warm, retry_after_s=routes.WARMING_RETRY_S)
                payload = {"format": keys.FORMAT, "key": key, "route": "vin", "inputs": inp, "result_url": url or "/api/m/vin"}
                enq = store.enqueue(conn, kind=keys.KIND, queue_name=keys.QUEUE, payload=payload, dedupe=keys.dedupe_key(key), requested_by=who, rid=rid)
            out = self._wait(enq.job_id, key, set_id, car=car, t0=t0)
            if out == "moved" and attempt == 0:
                plog.event("compute_pointer_moved", rid=rid, job=keys.public_job_id(enq.job_id), route="vin")
                continue
            if out == "moved":
                return Priced("busy", car=car, why=f"job {keys.public_job_id(enq.job_id)} pointer_moved twice", seconds=took(), retry_after_s=3)
            return out
        raise AssertionError("unreachable")

    def _wait(self, job_id: int, key: str, set_id: int, *, car: dict, t0: float):
        pub = keys.public_job_id(job_id)
        deadline = t0 + routes.WAIT_S
        ev = store.WAITER.register(job_id)
        st = None
        try:
            while True:
                ev.clear()
                with store.POOL.conn() as conn:
                    hit = store.cache_peek(conn, key, set_id)
                    if hit is not None:
                        waited = time.monotonic() - t0
                        if waited > 0.05:
                            store.DURATIONS.add(waited)
                        return Priced("ok", car=car, estimate=hit, seconds=round(waited, 2))
                    st = store.job_state(conn, job_id)
                if st is not None and st.status in ("failed", "cancelled"):
                    code = st.error_code
                    if code == "pointer_moved":
                        return "moved"
                    why = f"job {pub} {st.status}: {code}"
                    if code in _RETRYABLE:
                        return Priced("busy", car=car, why=why, seconds=round(time.monotonic() - t0, 2), retry_after_s=5)
                    return Priced("error", car=car, why=why, seconds=round(time.monotonic() - t0, 2))
                if st is not None and st.status == "succeeded":
                    err = routes._refused(st.result)
                    if err is not None:
                        raise err
                    with store.POOL.conn() as conn:
                        hit = store.cache_peek(conn, key, set_id)
                    if hit is not None:
                        return Priced("ok", car=car, estimate=hit, seconds=round(time.monotonic() - t0, 2))
                    return Priced("error", car=car, why=f"job {pub} succeeded without a cache row", seconds=round(time.monotonic() - t0, 2))
                left = deadline - time.monotonic()
                if left <= 0:
                    break
                ev.wait(min(0.5, left))
        finally:
            store.WAITER.unregister(job_id, ev)
        med = store.DURATIONS.median()
        if st is None or st.status == "queued":
            pos = st.queue_position if st is not None else None
            eta = None if pos is None else max(1, round(med * max(1, pos)))
            qpos = pos
        else:
            qpos = 0
            began = st.started_at.timestamp() if getattr(st.started_at, "timestamp", None) else None
            eta = max(1, round(med - (time.time() - began))) if began else round(med)
        return Priced("pending", car=car, seconds=round(time.monotonic() - t0, 2), job_id=pub, kind=keys.KIND, queue=keys.QUEUE, eta_s=eta, queue_position=qpos,
                      retry_after_s=routes.RETRY_AFTER_S)


def install() -> bool:
    """Make this the pricer of /m/vin/** (compute.install calls it when the VIN router is part of the build)."""
    pricing.set_pricer(ComputePricer())
    plog.event("vin_pricer_installed", pricer="compute")
    return True
