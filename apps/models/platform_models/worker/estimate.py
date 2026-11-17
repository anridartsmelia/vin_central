"""The estimate worker: claims `price.estimate` jobs from queue 'estimate', prices ONE car with the library and writes the answer to models.estimate_cache.

    python -m platform_models.worker.runner estimate        (VIN_PLATFORM_ROLE=estimate, DATABASE_URL_MODELS; role vin_models)

State, and the rule that keeps a price from being a guess. The worker claims nothing until the champion fits are loaded IN THIS PROCESS (fits.load, allow_fit False:
every fit the current key names must be on disk). Until then it
  - keeps a models.run row (kind 'estimate.worker', status running) up to date every ~15 s with `fits_ready`, the reason and the warm job: the Python API reads that row
    (server/compute/store.fits_state); with no worker that is ready it answers 202 `warming` and enqueues nothing,
  - asks for the stage WARM JOB (kind 'vinprice.warm', queue 'batch', dedupe key per serving set and code stamp) when fits are missing: the batch worker loads or fits them in
    a child process; this worker looks again every 10 s and becomes ready when they are on disk.
A pointer move makes the worker not ready again (it drops its in-memory fits and datasets) and the same sequence runs for the new set.

The job. payload = {key, route, inputs, result_url} as the API built it (server/compute/keys.py). The worker checks that the inputs hash to the key, that the code stamp
and the serving set are the ones it runs, that the cache has no row yet (a job queued behind its own twin, or a retry), then calls the library's estimate with the same
arguments the library's own handler uses (`demandlab.api._vp_answer`: inline=False, the bid policy) and stores the body. A body with the library's `warming` flag is NEVER
stored: the job is handed back (fits_loading) and the worker turns not ready.
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any

from psycopg.types.json import Jsonb

from ..server.compute import keys
from . import common, fits, jobs
from .common import jlog
from .runner import JobCtx, JobFailed, Spec, Worker

POINTER_S = 5.0          # how often the serving pointer is read
LOAD_RETRY_S = 10.0      # how often missing fits are looked for again
PUBLISH_S = 15.0         # how often the state row is refreshed (the API believes a row for 60 s)
WARM_RETRY_S = 120.0     # at most one warm job enqueued per this many seconds by one worker
_EARLIEST = re.compile(r"earliest date this page prices for is (\d{4}-\d{2}-\d{2})")


class State:
    """What this worker knows about itself; kept in Worker.extra['est']."""

    def __init__(self) -> None:
        self.est: Any = None
        self.code_stamp: str | None = None
        self.fit_version: str | None = None
        self.ready = False
        self.reason = "starting"
        self.set_id: int | None = None              # the set the loaded fits belong to
        self.serving_id: int | None = None          # the set the pointer names now
        self.serving: dict | None = None
        self.report: dict | None = None
        self.warm_job: int | None = None
        self.warm_status: str | None = None
        self.run_id: int | None = None
        self.last_pointer = 0.0
        self.last_try = 0.0
        self.last_publish = 0.0
        self.last_warm = 0.0
        self.loads = 0
        self.jobs_done = 0


def _state(w: Worker) -> State:
    return w.extra["est"]


# ---------------------------------------------------------------------------------------------------------------- start, tick, stop
def on_start(w: Worker) -> None:
    st: State = w.extra.setdefault("est", State())
    st.est = fits.import_library()
    lib_root = Path(st.est.__file__).resolve().parent.parent     # demandlab/vinprice/estimate.py -> demandlab/
    st.code_stamp = keys.code_stamp(lib_root)
    st.fit_version = os.environ.get("FIT_VERSION") or str(st.est.FIT_VERSION)
    w.conn.execute("UPDATE models.run SET status = 'failed', finished_at = now(), summary = coalesce(summary, '{}'::jsonb) || '{\"ended\":\"replaced by a new start\"}'::jsonb "
                   "WHERE kind = %s AND label = %s AND status = 'running'", (keys.WORKER_KIND, w.name))
    r = w.conn.execute("INSERT INTO models.run (kind, label, status, params, host, pid, summary) VALUES (%s, %s, 'running', %s, %s, %s, %s) RETURNING id",
                       (keys.WORKER_KIND, w.name, Jsonb({"code_stamp": st.code_stamp, "fit_version": st.fit_version}), common.host_name(), os.getpid(),
                        Jsonb({"fits_ready": False, "reason": "starting"}))).fetchone()
    st.run_id = int(r["id"])
    jlog("estimate_worker_started", run=st.run_id, code_stamp=st.code_stamp, fit_version=st.fit_version, rss_mb=round(common.rss_mb(), 1))


def on_stop(w: Worker) -> None:
    st = _state(w)
    if st.run_id is None or w.conn is None or w.conn.closed:
        return
    w.conn.execute("UPDATE models.run SET status = 'succeeded', finished_at = now(), summary = %s WHERE id = %s",
                   (Jsonb({"fits_ready": False, "reason": "stopped", "jobs_done": st.jobs_done}), st.run_id))


def ready(w: Worker) -> bool:
    return _state(w).ready


def tick(w: Worker) -> None:
    st = _state(w)
    now = time.monotonic()
    if now - st.last_pointer >= POINTER_S:
        st.last_pointer = now
        _read_pointer(w, st)
    if not st.ready and st.serving is not None and now - st.last_try >= LOAD_RETRY_S:
        st.last_try = now
        _try_load(w, st)
    if now - st.last_publish >= PUBLISH_S:
        _publish(w, st)


def _read_pointer(w: Worker, st: State) -> None:
    from platform_models.registry import db as rdb
    serving = rdb.read_serving(w.conn)
    st.serving = serving
    st.serving_id = serving["snapshot_set_id"] if serving else None
    if st.ready and st.serving_id != st.set_id:
        jlog("pointer_moved", "warning", loaded_set=st.set_id, serving_set=st.serving_id)
        st.ready, st.reason, st.set_id = False, "pointer_moved", None
        fits.release()
        st.last_try = 0.0
        _publish(w, st)
    elif serving is None:
        st.ready, st.reason = False, "pointer_missing"


def _try_load(w: Worker, st: State) -> None:
    serving = st.serving
    st.loads += 1
    t0 = time.monotonic()
    try:
        rep = fits.load(allow_fit=False)
    except Exception as e:  # noqa: BLE001 - a dataset that cannot be read: not ready, say why, look again later
        st.ready, st.reason = False, "load_failed"
        st.report = {"error": f"{type(e).__name__}: {str(e)[:200]}"}
        jlog("fits_load_failed", "error", error=type(e).__name__, detail=str(e)[:300])
        return
    st.report = rep.brief()
    why = fits.matches_pointer(serving, rep)
    if why is not None:
        st.ready, st.reason = False, "pointer_mismatch"
        jlog("fits_pointer_mismatch", "error", detail=why)
        return
    if not rep.ok:
        st.ready, st.reason = False, "fits_missing"
        jlog("fits_missing", "warning", missing=rep.missing[:30], failed=rep.failed[:5], seconds=round(time.monotonic() - t0, 1))
        _ensure_warm_job(w, st)
        return
    st.ready, st.reason, st.set_id, st.warm_job = True, "ready", serving["snapshot_set_id"], None
    jlog("fits_ready", set=st.set_id, loaded=rep.loaded, seconds=rep.seconds, rss_mb=rep.rss_mb, datasets=rep.datasets, touch_errors=rep.touch_errors[:3])
    _publish(w, st)


def _ensure_warm_job(w: Worker, st: State) -> None:
    """Ask for the warm job (idempotent: the dedupe key names the serving set and the code stamp)."""
    sid = st.serving_id
    if st.warm_job is not None:
        s = jobs.status(w.conn, st.warm_job)
        st.warm_status = None if s is None else s["status"]
        if s is None or s["status"] in ("succeeded", "failed", "cancelled"):
            st.warm_job = None
    if st.warm_job is not None or sid is None:
        return
    if time.monotonic() - st.last_warm < WARM_RETRY_S and st.last_warm:
        return
    st.last_warm = time.monotonic()
    jid, created, status = jobs.enqueue(w.conn, kind=keys.WARM_KIND, queue="batch", payload={"snapshot_set_id": sid, "code_stamp": st.code_stamp, "why": "fits missing"},
                                        dedupe=keys.warm_dedupe_key(sid, st.code_stamp or "-"), requested_by=f"worker:{w.name}", max_attempts=2)
    st.warm_job, st.warm_status = jid, status
    jlog("warm_job_requested", job=f"j{jid}", created=created, status=status, set=sid)


def _publish(w: Worker, st: State) -> None:
    st.last_publish = time.monotonic()
    if st.run_id is None:
        return
    rep = st.report or {}
    summary = {"fits_ready": st.ready, "reason": st.reason, "warm_job": st.warm_job, "warm_status": st.warm_status, "loaded": rep.get("loaded"),
               "fitted": rep.get("fitted"), "missing": (rep.get("missing") or [])[:20], "rss_mb": round(common.rss_mb(), 1), "jobs_done": st.jobs_done,
               "code_stamp": st.code_stamp, "fit_version": st.fit_version, "serving_set": st.serving_id, "pid": os.getpid()}
    w.conn.execute("UPDATE models.run SET snapshot_set_id = %s, summary = %s WHERE id = %s", (st.set_id if st.ready else st.serving_id, Jsonb(summary), st.run_id))


# ---------------------------------------------------------------------------------------------------------------- the job
def _refusal(message: str) -> dict:
    """The 422 the API would have answered, carried back through the job result (the as_of rule the worker's own data applies)."""
    low = message.lower()
    if "is not a date" in low:
        return {"refused": {"status": 422, "code": "as_of_invalid", "message": "as_of must be a date, YYYY-MM-DD.", "details": [{"field": "as_of", "issue": "as_of_invalid"}]}}
    if "falls inside the data" in low:
        m = _EARLIEST.search(message)
        return {"refused": {"status": 422, "code": "as_of_before_data", "message": "as_of falls inside the data; the page prices from a later date.",
                            "params": {"earliest": m.group(1)} if m else None, "details": [{"field": "as_of", "issue": "as_of_before_data"}]}}
    return {"refused": {"status": 422, "code": "validation_failed", "message": message[:280]}}


def price_estimate(ctx: JobCtx, payload: dict) -> dict:
    w, st = ctx.worker, _state(ctx.worker)
    inp, key = payload.get("inputs"), payload.get("key")
    if not isinstance(inp, dict) or not isinstance(key, str):
        raise JobFailed("internal_error", "the job payload has no inputs or no key", retry=False)
    if keys.key_of(inp) != key:
        raise JobFailed("internal_error", "the job inputs do not hash to the job key", retry=False)
    if inp.get("code_stamp") != st.code_stamp or inp.get("fit_version") != st.fit_version:
        raise JobFailed("store_unavailable", "the API and this worker run different library code or FIT_VERSION", retry=True, delay_s=15)
    set_id = int(inp["snapshot_set_id"])
    from platform_models.registry import db as rdb
    serving = rdb.read_serving(w.conn)
    if serving is None or serving["snapshot_set_id"] != set_id or st.set_id != set_id:
        raise JobFailed("pointer_moved", f"the job was queued for snapshot set {set_id}; the serving set is {serving['snapshot_set_id'] if serving else None}", retry=False)
    row = w.conn.execute("SELECT 1 AS x FROM models.estimate_cache WHERE cache_key = %s AND snapshot_set_id = %s AND (expires_at IS NULL OR expires_at > now())",
                         (key, set_id)).fetchone()
    if row is not None:
        return {"cache_key": key, "served": "cache_hit", "seconds": 0.0}
    est = st.est
    try:
        when = est.check_as_of(inp["as_of"])
    except ValueError as e:
        return _refusal(str(e))
    from demandlab import maxbid as maxbid_mod
    pol = inp["policy"]
    policy = maxbid_mod.BidPolicy(pol["capital_rate"], pol["margin_pct"], pol["risk_factor"], pol["repair_contingency"], pol["carry_in_bid"])
    ctx.progress(0.1, "pricing")
    t0 = time.monotonic()
    out = est.estimate(inp["car"], as_of=when, repair=inp.get("repair"), lang=inp.get("lang") or "en", inline=False, policy=policy)
    seconds = round(time.monotonic() - t0, 2)
    ctx.check()
    if out.get("warming"):
        st.ready, st.reason, st.last_try = False, "fits_lost", 0.0
        raise JobFailed("fits_loading", "a fit this answer needs is not loaded; the answer was not stored", retry=True, delay_s=10)
    body = keys.normalize(out)
    json.dumps(body, allow_nan=False)                 # a body that is not strict JSON must fail here, not in a reader
    w.conn.execute(keys.CACHE_UPSERT, (key, set_id, st.fit_version, Jsonb(inp), Jsonb(body), keys.CACHE_TTL_S))
    st.jobs_done += 1
    return {"cache_key": key, "served": "computed", "seconds": seconds, "ok": bool(body.get("ok"))}


# ---------------------------------------------------------------------------------------------------------------- spec
def make_spec(env) -> Spec:
    return Spec(role="estimate", queues=[keys.QUEUE], capabilities=[], handlers={keys.KIND: price_estimate},
                lease_s=common.env_int("WORKER_LEASE_S", 60, env), heartbeat_s=common.env_float("WORKER_HEARTBEAT_S", 15.0, env),
                drain_s=common.env_float("WORKER_DRAIN_S", 60.0, env), idle_s=common.env_float("WORKER_IDLE_S", 2.0, env), run_rows=False,
                ready=ready, tick=tick, on_start=on_start, on_stop=on_stop,
                info=lambda w: {"fits_ready": _state(w).ready, "reason": _state(w).reason, "set": _state(w).set_id}, version=env.get("PLATFORM_VERSION"))
