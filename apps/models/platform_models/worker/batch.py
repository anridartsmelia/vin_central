"""The batch worker: claims queue 'batch' (role vin_batch) and runs the long, niced work.

    python -m platform_models.worker.runner batch        (VIN_PLATFORM_ROLE=batch, DATABASE_URL_BATCH; nice 10, cores 8-39)

Kinds:

    vinprice.warm        the STAGE WARM JOB: load the champion fits from the data root, and fit the ones that are missing (the library's code hash or the data changed). A child
                         process (warm.py); `fitted == 0` is "a restart refits nothing". After a refit the new pickles are registered (registry adopt) so the registry
                         and the files agree. Enqueued by an estimate worker that finds fits missing (estimate.py) or by an administrator (POST /m/ops/jobs).
    backtest.market      the library's backtest (`python -m demandlab.backtest --grain market|segment`) on a derived directory that is NOT the serving one
    backtest.segment     (a derived directory is immutable once it is the serving set's: a backtest writes cells into it, so it runs on a copy or a new directory)
    backtest.vinprice    the library's price-by-VIN backtest; refused on the serving set unless the job says `acknowledge_serving_write`
    registry.promote     platform_models.registry.promote on the batch role: gates (integrity, freshness, row counts, golden, fits, unchanged) and the pointer move
    registry.rollback    platform_models.registry.rollback
    derive.chain         NOT IMPLEMENTED yet (the nightly chain will be a pipeline); the job fails with a clear message instead of doing something else

and, only when PLATFORM_TEST_KINDS=1 (stage verification): test.sleep, test.child, test.fail, test.events.

Every job gets a models.run row and models.run_event rows (runner.Worker). Parameters are validated here (the API validated them once; a job row is data, not trust):
unknown parameters are refused, paths must resolve under the data root, names are [a-z0-9_] only.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
from pathlib import Path
from types import SimpleNamespace

from . import common, fits
from .child import run_child
from .runner import JobCtx, JobFailed, Spec, Worker

NAME = re.compile(r"^[a-z0-9_]{1,40}$")
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
WARM_TIMEOUT_S = 5400.0
BACKTEST_TIMEOUT_S = 6 * 3600.0
MAX_PATHS = 5000


# ---------------------------------------------------------------------------------------------------------------- helpers
def data_root() -> Path:
    return common.data_root()


def _invalid(msg: str) -> JobFailed:
    return JobFailed("invalid_input", msg, retry=False)


def _only(params: dict, allowed: set[str], kind: str) -> None:
    extra = sorted(set(params) - allowed)
    if extra:
        raise _invalid(f"{kind}: unknown parameter(s) {extra}; allowed: {sorted(allowed)}")


def derived_dir(w: Worker, rel, *, allow_serving: bool = False) -> Path:
    """A derived directory named relative to the data root. It must exist, lie under the data root, and not be the SERVING set's (immutable once complete)."""
    if not isinstance(rel, str) or not rel or "\0" in rel:
        raise _invalid("params.derived must name a derived directory under the data root, for example derived/2026-10-11T09-07Z")
    root = data_root()
    p = Path(os.path.realpath(root / rel))
    if root not in p.parents:
        raise _invalid("params.derived resolves outside the data root")
    if not (p / "panel_market.parquet").exists():
        raise _invalid("params.derived is not a derived directory (no panel_market.parquet)")
    if not allow_serving:
        from platform_models.registry import db as rdb
        serving = rdb.read_serving(w.conn)
        if serving and serving.get("derived"):
            sp = Path(os.path.realpath(root / serving["derived"]["rel_path"]))
            if sp == p:
                raise _invalid("the serving set's derived directory is immutable; run on a copy or a new derived directory")
    return p


def lab_root() -> Path:
    import importlib.util
    spec = importlib.util.find_spec("demandlab")
    if spec is None or not spec.origin:
        raise JobFailed("internal_error", "the demand-lab library is not importable in this worker", retry=False)
    return Path(spec.origin).resolve().parent


def _py(module: str, *args: str) -> list[str]:
    return [sys.executable, "-m", module, *args]


def _tail(res, n: int = 8) -> str:
    return " | ".join(l.strip() for l in res.tail[-n:] if l.strip())[:900]


# ---------------------------------------------------------------------------------------------------------------- vinprice.warm
def _register_fits(w: Worker, ctx: JobCtx) -> dict:
    """After a refit: register the new pickles (and nothing else changes). Failure is reported in the result, it does not fail the warm."""
    try:
        from platform_models.registry import adopt
        r = adopt.adopt(str(data_root()), lab_backend=os.environ.get("DEMAND_LAB_HOME"), require_port=common.STAGE_PG_PORT if common.stage_mode() else None, workers=4)
        f = r.get("fits", {})
        ctx.event("fits_registered", {k: f.get(k) for k in ("inserted", "unchanged", "updated", "drift")})
        return {"ok": True, **{k: f.get(k) for k in ("inserted", "unchanged", "updated", "drift")}}
    except Exception as e:  # noqa: BLE001
        ctx.event("fits_registration_failed", {"error": f"{type(e).__name__}: {str(e)[:200]}"}, level="warn")
        return {"ok": False, "error": f"{type(e).__name__}: {str(e)[:200]}"}


def vinprice_warm(ctx: JobCtx, payload: dict) -> dict:
    from platform_models.registry import db as rdb
    w = ctx.worker
    payload = payload.get("params", payload) if isinstance(payload, dict) and "params" in payload else payload     # POST /m/ops/jobs wraps parameters in `params`
    _only(payload, {"snapshot_set_id", "code_stamp", "why", "allow_fit"}, "vinprice.warm")
    serving = rdb.read_serving(w.conn)
    if serving is None:
        raise JobFailed("store_unavailable", "the registry has no serving set", retry=True, delay_s=30)
    want = payload.get("snapshot_set_id")
    if isinstance(want, int) and want != serving["snapshot_set_id"]:
        raise JobFailed("pointer_moved", f"the job was queued for snapshot set {want}; the serving set is {serving['snapshot_set_id']}", retry=False)
    allow_fit = payload.get("allow_fit", True) is not False
    state: dict = {"result": None}

    def on_line(line: str) -> None:
        if not line.startswith("{"):
            return
        try:
            o = json.loads(line)
        except ValueError:
            return
        if o.get("ev") == "progress":
            ctx.progress(o.get("fraction"), re.sub(r"[^a-z0-9_]", "_", str(o.get("step", "")).lower())[:40] or None)
        elif o.get("ev") == "result":
            state["result"] = o

    ctx.progress(0.0, "starting")
    argv = _py("platform_models.worker.warm", *(["--allow-fit"] if allow_fit else []))
    t0 = time.monotonic()
    res = run_child(ctx, argv, line_cb=on_line, timeout_s=common.env_float("WARM_TIMEOUT_S", WARM_TIMEOUT_S))
    r = state["result"]
    if r is None:
        raise JobFailed("fit_failed", f"the warm child (exit {res.returncode}) produced no result: {_tail(res)}", retry=True, delay_s=30)
    why = fits.matches_pointer(serving, SimpleNamespace(derived=r.get("derived"), central=r.get("central")))
    if why is not None:
        raise JobFailed("pointer_moved", why, retry=False)
    if not r.get("ok"):
        raise JobFailed("fit_failed", f"fits missing {r.get('missing')}; failed {r.get('failed')}", retry=True, delay_s=30)
    registered = _register_fits(w, ctx) if r.get("fitted", 0) > 0 else None
    out = {"snapshot_set_id": serving["snapshot_set_id"], "loaded": r.get("loaded"), "fitted": r.get("fitted"), "seconds": r.get("seconds"), "wall_s": round(time.monotonic() - t0, 1),
           "rss_mb": r.get("rss_mb"), "datasets": r.get("datasets"), "touch_errors": r.get("touch_errors"), "registered": registered,
           "how": {h: sum(1 for e in r.get("entries", []) if e.get("how") == h) for h in ("memory", "disk", "fitted")}}
    ctx.event("warm_done", out)
    return out


# ---------------------------------------------------------------------------------------------------------------- backtests
def _backtest(grain: str):
    def run(ctx: JobCtx, payload: dict) -> dict:
        w = ctx.worker
        params = payload.get("params", payload) if isinstance(payload, dict) else {}
        _only(params, {"derived", "paths", "approaches", "since", "supply", "tag_suffix"}, f"backtest.{grain}")
        d = derived_dir(w, params.get("derived"))
        argv = _py("demandlab.backtest", "--derived", str(d), "--grain", grain)
        paths = params.get("paths")
        if paths is not None:
            if not isinstance(paths, int) or isinstance(paths, bool) or not 10 <= paths <= MAX_PATHS:
                raise _invalid(f"params.paths must be an integer from 10 to {MAX_PATHS}")
            argv += ["--paths", str(paths)]
        ap = params.get("approaches")
        if ap is not None:
            if not isinstance(ap, list) or not ap or not all(isinstance(a, str) and NAME.match(a) for a in ap):
                raise _invalid("params.approaches must be a list of names ([a-z0-9_])")
            argv += ["--approaches", ",".join(ap)]
        if params.get("since") is not None:
            if not isinstance(params["since"], str) or not DATE.match(params["since"]):
                raise _invalid("params.since must be a date, YYYY-MM-DD")
            argv += ["--since", params["since"]]
        if params.get("supply") is not None:
            if params["supply"] not in ("actual", "forecast"):
                raise _invalid("params.supply must be actual or forecast")
            argv += ["--supply", params["supply"]]
        if params.get("tag_suffix"):
            if not isinstance(params["tag_suffix"], str) or not NAME.match(params["tag_suffix"]):
                raise _invalid("params.tag_suffix must be [a-z0-9_]")
            argv += ["--tag-suffix", params["tag_suffix"]]
        ctx.progress(None, "running")
        res = run_child(ctx, argv, timeout_s=common.env_float("BACKTEST_TIMEOUT_S", BACKTEST_TIMEOUT_S))
        if res.returncode != 0:
            raise JobFailed("fit_failed", f"the backtest exited with {res.returncode}: {_tail(res)}", retry=False)
        return {"derived": str(d.relative_to(data_root())), "grain": grain, "seconds": res.seconds, "tail": res.tail[-6:]}
    return run


def backtest_vinprice(ctx: JobCtx, payload: dict) -> dict:
    params = payload.get("params", payload) if isinstance(payload, dict) else {}
    _only(params, {"target", "approaches", "acknowledge_serving_write"}, "backtest.vinprice")
    if params.get("acknowledge_serving_write") is not True:
        raise _invalid("backtest.vinprice writes leaderboards into the newest central snapshot's results directory, which the serving set registers; pass acknowledge_serving_write: true only on a data root where that is intended")
    target = params.get("target", "all")
    if target not in ("all", "resale", "new", "auction"):
        raise _invalid("params.target must be all, resale, new or auction")
    argv = _py("demandlab.vinprice.backtest", "--target", target)
    ap = params.get("approaches")
    if ap is not None:
        if not isinstance(ap, list) or not ap or not all(isinstance(a, str) and NAME.match(a) for a in ap):
            raise _invalid("params.approaches must be a list of names ([a-z0-9_])")
        argv += ["--approaches", ",".join(ap)]
    ctx.progress(None, "running")
    res = run_child(ctx, argv, timeout_s=common.env_float("BACKTEST_TIMEOUT_S", BACKTEST_TIMEOUT_S))
    if res.returncode != 0:
        raise JobFailed("fit_failed", f"the vinprice backtest exited with {res.returncode}: {_tail(res)}", retry=False)
    return {"target": target, "seconds": res.seconds, "tail": res.tail[-6:]}


# ---------------------------------------------------------------------------------------------------------------- registry actions
def _registry_conn(w: Worker):
    return w.new_connection()


def assert_servable(conn, set_id: int, what: str) -> None:
    """Refuse to move the serving pointer to a set the library would not serve.

    Until the library follows the registry pointer natively it prices from the NEWEST snapshot directories by name (`demandlab.vinprice.snap.latest`), whatever the pointer
    says. A pointer on any other set (a rollback to the previous one, a promotion of an older one) therefore leaves every estimate worker refusing it (`pointer_mismatch`): no
    price can be made, and nothing ends it but another pointer move. The move is refused HERE, before it happens, with the reason."""
    from platform_models.registry import db as rdb
    with conn.cursor() as cur:
        s = rdb.get_set(cur, set_id)
    if s is None:
        return                                  # the registry call itself says "no such set"
    d, c = (s.get("derived") or {}).get("label"), (s.get("central") or {}).get("label")
    try:
        from demandlab.vinprice.snap import latest
        snap = latest()
        nd, nc = snap.derived.name, snap.central.name
    except Exception as e:  # noqa: BLE001 - not being able to tell is a refusal too: a blind pointer move is how the service is lost
        raise JobFailed("internal_error", f"{what} refused: cannot tell which snapshots the library serves ({type(e).__name__}: {str(e)[:120]})", retry=False) from None
    if (d, c) != (nd, nc):
        raise JobFailed("promote_gate_failed",
                        f"{what} refused: set {set_id} is not served by the library (it names derived {d} and central {c}; the library prices from the newest snapshot directories by name, "
                        f"derived {nd} and central {nc}, until it follows the pointer natively). Moving the pointer there would leave every estimate worker refusing it.", retry=False)


def registry_promote(ctx: JobCtx, payload: dict) -> dict:
    from platform_models.registry import db as rdb
    from platform_models.registry import promote as pm
    w = ctx.worker
    _only(payload, {"snapshot_set_id", "expected_serving", "note"}, "registry.promote")
    set_id = payload.get("snapshot_set_id")
    if not isinstance(set_id, int) or isinstance(set_id, bool):
        raise _invalid("snapshot_set_id must be an integer")
    lab = os.environ.get("DEMAND_LAB_HOME")
    if not lab:
        raise JobFailed("internal_error", "DEMAND_LAB_HOME is not set in this worker (the golden gate measures the staged library)", retry=False)
    src = str(Path(__file__).resolve().parents[2])
    runner = pm.subprocess_golden_runner(lab_backend=lab, platform_src=src, package=os.environ.get("PRICE_ENGINE_PACKAGE"), timeout_s=3600)
    params = pm.GateParams(max_derived_age_days=common.env_int("PROMOTE_MAX_DERIVED_AGE_DAYS", 21), max_central_age_days=common.env_int("PROMOTE_MAX_CENTRAL_AGE_DAYS", 7),
                           allow_older=os.environ.get("PROMOTE_ALLOW_OLDER") == "1")
    conn = _registry_conn(w)
    try:
        exp = payload.get("expected_serving")
        cur = rdb.read_serving(conn)
        if isinstance(exp, int) and cur is not None and cur["snapshot_set_id"] != exp:
            raise JobFailed("pointer_moved", f"the job expected set {exp} to be serving; set {cur['snapshot_set_id']} is", retry=False)
        assert_servable(conn, set_id, "promote")
        ctx.progress(0.05, "gates")
        try:
            rep = pm.promote(str(data_root()), set_id, actor=f"job:{ctx.job.public_id} by {ctx.job.requested_by or '?'}", note=payload.get("note"), params=params,
                             golden_runner=runner, conn=conn, progress=lambda m: ctx.event("promote", {"message": str(m)[:200]}))
        except pm.GateFailed as e:
            raise JobFailed("promote_gate_failed", f"gate {e.gate}: " + "; ".join(e.reasons)[:600], retry=False) from None
        except rdb.RegistryError as e:
            raise JobFailed("promote_gate_failed", str(e)[:600], retry=False) from None
    finally:
        conn.close()
    return {"set_id": rep.get("set_id"), "action": rep.get("action"), "previous_serving": rep.get("previous_serving"), "seconds": rep.get("seconds"),
            "gates": {k: bool(v.get("ok")) for k, v in (rep.get("gates") or {}).items()}}


def registry_rollback(ctx: JobCtx, payload: dict) -> dict:
    from platform_models.registry import db as rdb
    from platform_models.registry import promote as pm
    w = ctx.worker
    _only(payload, {"expected_serving", "expected_previous", "note"}, "registry.rollback")
    conn = _registry_conn(w)
    try:
        with conn.cursor() as cur:
            ptr = rdb.get_pointer(cur)
        es, ep = payload.get("expected_serving"), payload.get("expected_previous")
        if (isinstance(es, int) and ptr.get("serving", {}).get("snapshot_set_id") != es) or (isinstance(ep, int) and ptr.get("previous", {}).get("snapshot_set_id") != ep):
            raise JobFailed("pointer_moved", "the pointer is not where the rollback request saw it", retry=False)
        prev = (ptr.get("previous") or {}).get("snapshot_set_id")
        if isinstance(prev, int):
            assert_servable(conn, prev, "rollback")
        try:
            rep = pm.rollback(str(data_root()), actor=f"job:{ctx.job.public_id} by {ctx.job.requested_by or '?'}", note=payload.get("note"), conn=conn)
        except pm.GateFailed as e:
            raise JobFailed("promote_gate_failed", f"gate {e.gate}: " + "; ".join(e.reasons)[:600], retry=False) from None
        except rdb.RegistryError as e:
            raise JobFailed("promote_gate_failed", str(e)[:600], retry=False) from None
    finally:
        conn.close()
    return {"action": rep.get("action"), "serving": rep.get("serving"), "previous": rep.get("previous")}


def derive_chain(ctx: JobCtx, payload: dict) -> dict:
    raise JobFailed("internal_error", "derive.chain is the nightly pipeline (freeze, spells, panel, supply, backtests, outcomes, promote), which is not built yet; the batch worker does not run it", retry=False)


# ---------------------------------------------------------------------------------------------------------------- test kinds (stage verification only)
def test_sleep(ctx: JobCtx, payload: dict) -> dict:
    """Sleeps `seconds` in steps of 0.5 s, reporting progress, checking for cancel; `fail_after` makes it fail at that second (retry as `retry`)."""
    secs = float(payload.get("seconds", 5))
    fail_after = payload.get("fail_after")
    t0 = time.monotonic()
    ctx.event("test_sleep_started", {"seconds": secs})
    while time.monotonic() - t0 < secs:
        ctx.check()
        if ctx.draining and ctx.worker.drain_expired():
            raise JobFailed("store_unavailable", "drain time over", retry=True, delay_s=0)
        if fail_after is not None and time.monotonic() - t0 >= float(fail_after):
            raise JobFailed("fit_failed", "test.sleep was told to fail", retry=bool(payload.get("retry")), delay_s=1)
        ctx.progress((time.monotonic() - t0) / secs, "sleeping")
        time.sleep(0.5)
    return {"slept_s": round(time.monotonic() - t0, 1), "attempt": ctx.job.attempts, "worker": ctx.worker.name}


def test_child(ctx: JobCtx, payload: dict) -> dict:
    """Runs `sleep N` as a child process (cancel, lost lease and drain stop it)."""
    n = int(payload.get("seconds", 5))
    res = run_child(ctx, ["/bin/sh", "-c", f"echo started; sleep {n}; echo finished"], timeout_s=n + 30)
    if res.returncode != 0:
        raise JobFailed("fit_failed", f"exit {res.returncode}", retry=False)
    return {"tail": res.tail, "seconds": res.seconds}


def test_fail(ctx: JobCtx, payload: dict) -> dict:
    raise JobFailed(payload.get("code", "fit_failed"), "test.fail was asked to fail", retry=bool(payload.get("retry")), delay_s=int(payload.get("delay_s", 1)))


def test_events(ctx: JobCtx, payload: dict) -> dict:
    for i in range(int(payload.get("n", 5))):
        ctx.event("test_event", {"i": i}, level="info")
        ctx.progress((i + 1) / int(payload.get("n", 5)), "events")
    return {"n": int(payload.get("n", 5))}


TEST_HANDLERS = {"test.sleep": test_sleep, "test.child": test_child, "test.fail": test_fail, "test.events": test_events}


def handlers(env) -> dict:
    h = {"vinprice.warm": vinprice_warm, "backtest.market": _backtest("market"), "backtest.segment": _backtest("segment"), "backtest.vinprice": backtest_vinprice,
         "registry.promote": registry_promote, "registry.rollback": registry_rollback, "derive.chain": derive_chain}
    if env.get("PLATFORM_TEST_KINDS") == "1" and env.get("VIN_STAGE") == "1":
        h.update(TEST_HANDLERS)
    return h


def make_spec(env) -> Spec:
    return Spec(role="batch", queues=["batch"], capabilities=[], handlers=handlers(env), lease_s=common.env_int("WORKER_LEASE_S", 900, env),
                heartbeat_s=common.env_float("WORKER_HEARTBEAT_S", 60.0, env), drain_s=common.env_float("WORKER_DRAIN_S", 300.0, env),
                idle_s=common.env_float("WORKER_IDLE_S", 2.0, env), run_rows=True, version=env.get("PLATFORM_VERSION"))
