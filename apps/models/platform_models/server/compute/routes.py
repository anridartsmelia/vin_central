"""The two per-car routes of the compute path: /m/lab/vinprice and /m/lab/vinprice/estimate, answered from the cache, a job, or a 202.

See the package docstring for the flow and keys.py for what K is made of. This module owns the HTTP side:

  - the endpoints carry the SAME parameter list as the library's (read with inspect.signature from the library's own handler, so a 422 reads the same and
    a parameter the library adds cannot be silently dropped);
  - everything the library answers without a model stays inline and equal to the library's answer (a VIN that is not in vin-central and has no overrides, a
    make that is not a car, a model that is not known): `ok: false` with the reason, 200, no job;
  - a priced answer is NEVER computed here: the cache, or the estimate workers through ops.job (K as the dedupe key).

What this module never does: fit, load a fit, import torch, call the library's `estimate`, or answer a 200 that carries a price while the champion fits are not
loaded. The library's background warm-up (`estimate.warm_async`) is replaced by a no-op at install: in the API process nothing may start a fit.
"""
from __future__ import annotations

import importlib
import inspect
import os
import time
from pathlib import Path
from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse

from .. import hotswap, identity, limits
from .. import logging as plog
from ..identity import ApiError
from . import keys, store

WAIT_S = float(os.environ.get("COMPUTE_WAIT_S", "2.5"))     # contract: wait up to 2.5 s
POLL_AFTER_MS = 1500
RETRY_AFTER_S = 2
WARMING_POLL_MS = 5000
WARMING_RETRY_S = 5
HEAVY_LIMIT = 16     # the heavy class counted the library's inline fits; here a heavy request only WAITS (see install)

#: filled by install(): the code stamp and FIT_VERSION every key carries
STATE: dict[str, Any] = {"code_stamp": None, "fit_version": None, "installed": False}


def _api():
    return importlib.import_module("demandlab.api")


def _est():
    return importlib.import_module("demandlab.vinprice.estimate")


def _no_warm(snap=None) -> bool:
    """Replaces estimate.warm_async: in this process (and in the estimate workers) a missing fit is never made in the background."""
    return False


# ---------------------------------------------------------------------------------------------------------------- the answer paths
def _served(request: Request, body: dict, how: str) -> dict:
    """A 200: the answer as stored, with X-Served-From saying where it came from (docs/contracts/answer-contract.md section 2)."""
    ctx = request.scope.setdefault("platform", {})
    ctx["served_from"] = how
    if ctx.get("facts_headers"):
        ctx["facts_headers"] = [(k, how.encode()) if k == b"x-served-from" else (k, v) for k, v in ctx["facts_headers"]]
    return body


def _accepted(body: dict, retry_after_s: int, job: str | None) -> JSONResponse:
    headers = {"Retry-After": str(retry_after_s)}
    if job:
        headers["Location"] = f"/api/jobs/{job}"
    return JSONResponse(body, status_code=202, headers=headers)


def _pending(request: Request, *, rid: str, job_id: int, st: store.JobState | None, result_url: str, set_id: int, started: float) -> JSONResponse:
    ctx = request.scope.setdefault("platform", {})
    pub = keys.public_job_id(job_id)
    ctx["job"] = pub
    med = store.DURATIONS.median()
    if st is None or st.status == "queued":
        pos = (st.queue_position if st is not None and st.queue_position is not None else None)
        eta = None if pos is None else max(1, round(med * max(1, pos)))
        qpos = pos
    else:   # running
        qpos = 0
        began = st.started_at.timestamp() if getattr(st.started_at, "timestamp", None) else None
        eta = max(1, round(med - (time.time() - began))) if began else round(med)
    body = {"status": "pending", "rid": rid, "job_id": pub, "status_url": keys.status_url(job_id), "kind": keys.KIND, "queue": keys.QUEUE,
            "eta_s": eta, "queue_position": qpos, "poll_after_ms": POLL_AFTER_MS, "retry_after_s": RETRY_AFTER_S, "result_url": result_url, "snapshot_set_id": set_id}
    return _accepted(body, RETRY_AFTER_S, pub)


def stuck_error(fs: store.FitsState, set_id: int, rid: str) -> ApiError:
    """The serving set is one the estimate workers have given up on (pointer_mismatch: the library cannot serve it; load_failed: its data cannot be read). Nothing is loading and nothing
    will end by itself, so this is NOT a 202 warming (the page would poll it forever) but a plain 503 models_unavailable that names the reason; it is also an operator's alarm
    (the ops overview says estimate_fits_not_ready, the worker logs fits_pointer_mismatch)."""
    plog.event("compute_models_unavailable", "error", rid=rid, reason=fs.reason, workers=fs.workers, snapshot_set_id=set_id)
    return ApiError(503, "models_unavailable", "The price models cannot serve the current data set. This needs an operator; it will not resolve by waiting.",
                    retry_after_s=30, params={"reason": fs.reason, "snapshot_set_id": set_id}, reason=f"estimate workers cannot serve set {set_id}: {fs.reason}")


def _warming(request: Request, *, rid: str, fs: store.FitsState, result_url: str, set_id: int) -> JSONResponse:
    reason = "pointer_swapping" if fs.reason == "set_mismatch" else "fits_loading"
    body: dict[str, Any] = {"status": "warming", "rid": rid, "reason_code": reason, "poll_after_ms": WARMING_POLL_MS, "retry_after_s": WARMING_RETRY_S,
                            "result_url": result_url, "snapshot_set_id": set_id}
    pub = None
    if fs.warm_job is not None:
        pub = keys.public_job_id(fs.warm_job)
        body.update({"job_id": pub, "status_url": keys.status_url(fs.warm_job), "kind": keys.WARM_KIND, "queue": "batch", "eta_s": None, "queue_position": None})
        request.scope.setdefault("platform", {})["job"] = pub
    plog.event("compute_warming", rid=rid, reason=reason, workers=fs.workers, warm_job=pub)
    return _accepted(body, WARMING_RETRY_S, pub)


def _failed(st: store.JobState, rid: str, pub: str) -> ApiError:
    code = st.error_code
    if code in ("fits_loading", "store_unavailable", "lease_expired", "pointer_moved", "cancelled_by_admin"):
        return ApiError(503, "busy", "The system is busy preparing prices. Try again in a few seconds.", retry_after_s=5,
                        reason=f"job {pub} {st.status}: {code}")
    return ApiError(500, "internal_error", "Something went wrong on our side.", reason=f"job {pub} {st.status}: {code}", params={"job_id": pub})


def _refused(result: dict | None) -> ApiError | None:
    """A job can finish with a refusal instead of a price (the as_of the worker's own data would not accept): the same 422 the API would have said."""
    r = (result or {}).get("refused")
    if not isinstance(r, dict):
        return None
    return ApiError(int(r.get("status", 422)), r.get("code", "validation_failed"), r.get("message", "The request was refused."), params=r.get("params"),
                    details=r.get("details"))


# ---------------------------------------------------------------------------------------------------------------- the handler
def _overrides(api, vp, kw: dict) -> dict:
    return api._vp_overrides(**{k: kw.get(k) for k in vp.OVERRIDES})


def _policy(kw: dict) -> dict:
    return {"capital_rate": kw["capital_rate"], "margin_pct": kw["margin_pct"], "risk_factor": kw["risk_factor"],
            "repair_contingency": kw["repair_contingency"], "carry_in_bid": bool(kw["carry_in_bid"])}


def handle(request: Request, kw: dict, route: str):
    """One per-car request. `route` is 'vinprice' or 'estimate' (the library's `vinprice` and `vinprice_estimate`)."""
    api = _api()
    vp = api._vp()
    when = api._vp_as_of(kw.get("as_of"))        # HTTPException 422, rendered by app.py as as_of_invalid / as_of_before_data
    ov = _overrides(api, vp, kw)
    if route == "vinprice":
        car = vp.resolve(kw["vin"], ov)
        res = car["resolution"]
        if not res["found"] and not {"make", "model", "year"} <= set(res["overrides"]):
            why = " ".join(res["notes"]) or f"{kw['vin']} could not be resolved."
            return {"ok": False, "vin": res["vin"], "resolution": res, "reason": f"{why} Give make, model and year to price it anyway."}
    else:
        car = vp.manual(ov)
    res = car["resolution"]
    if not res["is_car"] or res.get("refused"):      # api._vp_answer's own early return: no model is involved
        return {"ok": False, "resolution": res, "provenance": car.get("provenance"),
                "reason": res.get("refused") or res["not_a_car_reason"] or "not a car this system prices"}
    return _priced(request, route, car, when, kw)


def _priced(request: Request, route: str, car: dict, when, kw: dict):
    ctx = request.scope.setdefault("platform", {})
    ident = request.state.identity
    rid = ctx.get("rid") or "-"
    as_of = when.date().isoformat()
    public = identity.public_path(request.scope["path"])
    url = keys.result_url(public, request.scope.get("query_string", b"").decode("latin-1"), as_of)
    lang = kw.get("lang") or "en"
    car_n = keys.drop_unused_bid(keys.normalize(car))
    store.WAITER.start()
    for attempt in (0, 1):
        target = hotswap.HOLDER.target
        if target is None:
            raise ApiError(503, "models_unavailable", "The price models are not ready yet.", reason="no serving target")
        set_id = target.set_id
        inp = keys.inputs(car=car_n, as_of=as_of, repair=kw.get("repair"), policy=_policy(kw), lang=lang, snapshot_set_id=set_id,
                          fit_version=STATE["fit_version"], code_stamp=STATE["code_stamp"])
        key = keys.key_of(inp)
        with store.POOL.conn() as conn:
            hit = store.cache_get(conn, key, set_id)
            if hit is not None:
                return _served(request, hit, "cache")
            fs = store.fits_state(conn, set_id)
            if not fs.ready and fs.reason in store.STUCK_REASONS:
                raise stuck_error(fs, set_id, rid)
            if not fs.ready:
                return _warming(request, rid=rid, fs=fs, result_url=url, set_id=set_id)
            payload = {"format": keys.FORMAT, "key": key, "route": route, "inputs": inp, "result_url": url}
            enq = store.enqueue(conn, kind=keys.KIND, queue_name=keys.QUEUE, payload=payload, dedupe=keys.dedupe_key(key), requested_by=ident.email, rid=rid)
        pub = keys.public_job_id(enq.job_id)
        ctx["job"] = pub
        out = _wait(request, enq.job_id, key, set_id, rid=rid, url=url)
        if out == "moved" and attempt == 0:
            plog.event("compute_pointer_moved", rid=rid, job=pub)
            continue
        if out == "moved":
            raise ApiError(503, "busy", "The price data was just updated. Try again in a few seconds.", retry_after_s=3, reason=f"job {pub} pointer_moved twice")
        return out
    raise AssertionError("unreachable")


def _wait(request: Request, job_id: int, key: str, set_id: int, *, rid: str, url: str):
    """Wait up to WAIT_S for the job: the 200 body, a 202 response, 'moved' (the pointer moved under the job), or an ApiError."""
    pub = keys.public_job_id(job_id)
    t0 = time.monotonic()
    deadline = t0 + WAIT_S
    ev = store.WAITER.register(job_id)
    st: store.JobState | None = None
    try:
        while True:
            ev.clear()                           # clear BEFORE looking: a notification that arrives after the look still wakes the wait below
            with store.POOL.conn() as conn:
                hit = store.cache_peek(conn, key, set_id)
                if hit is not None:
                    waited = time.monotonic() - t0
                    if waited > 0.05:               # the time this request waited is a lower bound of the job's time: good enough for an eta hint
                        store.DURATIONS.add(waited)
                    return _served(request, hit, "computed")
                st = store.job_state(conn, job_id)
            if st is not None and st.status in ("failed", "cancelled"):
                if st.error_code == "pointer_moved":
                    return "moved"
                raise _failed(st, rid, pub)
            if st is not None and st.status == "succeeded":
                err = _refused(st.result)
                if err is not None:
                    raise err
                # succeeded and no cache row: the row was removed or never written; one more look, then an honest error
                with store.POOL.conn() as conn:
                    hit = store.cache_peek(conn, key, set_id)
                if hit is not None:
                    return _served(request, hit, "computed")
                raise ApiError(500, "internal_error", "Something went wrong on our side.", reason=f"job {pub} succeeded without a cache row", params={"job_id": pub})
            left = deadline - time.monotonic()
            if left <= 0:
                break
            ev.wait(min(0.5, left))
    finally:
        store.WAITER.unregister(job_id, ev)
    return _pending(request, rid=rid, job_id=job_id, st=st, result_url=url, set_id=set_id, started=t0)


# ---------------------------------------------------------------------------------------------------------------- install
def _endpoint(lib_fn, route: str):
    """An endpoint with the library handler's parameter list, plus the request."""
    sig = inspect.signature(lib_fn, eval_str=True)
    params = [inspect.Parameter("request", inspect.Parameter.POSITIONAL_OR_KEYWORD, annotation=Request)] + list(sig.parameters.values())

    def endpoint(request, **kw):
        return handle(request, kw, route)

    endpoint.__signature__ = inspect.Signature(params)
    endpoint.__name__ = f"compute_{route}"
    endpoint.__doc__ = lib_fn.__doc__
    return endpoint


def build_router(api=None):
    from fastapi import APIRouter
    api = api or _api()
    r = APIRouter()
    r.add_api_route("/vinprice", _endpoint(api.vinprice, "vinprice"), methods=["GET"], include_in_schema=False)
    r.add_api_route("/vinprice/estimate", _endpoint(api.vinprice_estimate, "estimate"), methods=["GET"], include_in_schema=False)
    return r


def install(app, gate) -> dict:
    """Mount the two routes in FRONT of the mounted library routes (first match wins) and prepare the process. Idempotent."""
    if STATE["installed"]:
        return STATE
    api = _api()
    est = _est()
    est.warm_async = _no_warm                                # nothing in this process may start a fit
    lib_root = Path(importlib.import_module("demandlab").__file__).resolve().parent
    STATE["code_stamp"] = keys.code_stamp(lib_root)
    STATE["fit_version"] = os.environ.get("FIT_VERSION") or str(est.FIT_VERSION)
    router = build_router(api)
    before = len(app.router.routes)
    app.include_router(router, prefix="/m/lab/api", dependencies=gate)
    added = app.router.routes[before:]
    del app.router.routes[before:]
    app.router.routes[0:0] = added                           # the library's routes of the same path now come second
    if not os.environ.get("LIMIT_HEAVY"):                    # a heavy request here waits for a worker; it does not compute (see the package docstring)
        slot = limits.LIMITER._slots.get("heavy")            # noqa: SLF001 - the limiter has no public setter; app.py built it from the environment
        if slot is not None:
            slot.limit = max(slot.limit, HEAVY_LIMIT)
    STATE["installed"] = True
    plog.event("compute_installed", routes=[getattr(r, "path", "?") for r in added], code_stamp=STATE["code_stamp"], fit_version=STATE["fit_version"],
               wait_s=WAIT_S, heavy_limit=limits.LIMITER.snapshot().get("heavy", {}).get("limit"))
    return STATE
