#!/usr/bin/env python3
"""P2.8 integration checks of the compute path and the workers, against the RUNNING stage Python API on 127.0.0.1:8199 (started with the compute entry point) and the
stage workers, all on a SCRATCH database of the stage cluster. RUNS ON THE GPU HOST ONLY (tools/ci/P2.8.sh starts everything).

    integration.py warming --db D      no estimate worker is running: a per-car request answers 202 `warming`, never a price, and enqueues nothing
    integration.py main --db D         two estimate workers and a batch worker are up. The golden Camry through the compute path equals the P0.7 baseline; a VIN request
                                       and a hand-described car equal the library's own inline answer; 8 identical simultaneous lookups cost ONE job; 8 different cars all
                                       come back priced (some after a 202); errors and early answers; the warm job loads the fits with zero refits
    integration.py kill --db D         kill -9 of the estimate worker that holds a job: the job is taken over after the lease and completes once
    integration.py restart --db D      stop an estimate worker (SIGTERM, drain) and start it again: ready again with zero refits; the time is recorded
    integration.py jobs --db D         the batch and gpu workers: lease takeover after kill -9, SIGTERM drain, drain time over, cancel, capability filter, run rows and events,
                                       the promote and rollback jobs refuse what they must
    integration.py tailer --db D       progress.jsonl -> models.run and models.run_event, idempotent, rotation
    integration.py load --db D         light-route latency with and without a backtest running on cores 8-39 (RECORDED, not asserted: the target belongs to P4.2)
    integration.py refit --db D        (a SECOND stack on a scratch library whose fit keys differ, tools/ci/p28/refit-env.sh) the estimate worker asks for the warm job, the API answers
                                       202 warming naming it, the batch worker REFITS the champion set, answers become priced; a restart and a second warm job refit nothing

Signing: like tests/server/integration.py, the stage Nest private key comes from the ENVIRONMENT (ASSERTION_PRIVATE_KEY, ASSERTION_KID), put there by tools/ci/p28/itest.sh from the
mode-600 file; it signs short-lived test assertions and never reaches the app or the output. Database access for the checks goes through tools/stage/pg-stage.sh (a superuser psql
on the SCRATCH database; no password is printed). Exit 0 only when every check passed; one line per check, "ok:" or "FAIL:".
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import hashlib
import importlib.util
import inspect
import json
import os
import statistics
import subprocess
import sys
import threading
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tests.server import integration as base  # noqa: E402
from tests.server.integration import call, check, head, jbody, load_module, validate  # noqa: E402

PLATFORM = Path.home() / "platform"
PGS = PLATFORM / "tools" / "stage" / "pg-stage.sh"
WORKERS = PLATFORM / "tools" / "ci" / "p28" / "workers.sh"
Q = urllib.parse.quote

CARS = [  # make, model, year, mileage_km: popular units of the resale data, so each is priced
    ("TOYOTA", "Camry", 2015, 120000), ("TOYOTA", "Corolla", 2014, 95000), ("HONDA", "Civic", 2016, 70000), ("HONDA", "Accord", 2015, 110000),
    ("HYUNDAI", "Elantra", 2014, 100000), ("HYUNDAI", "Sonata", 2015, 90000), ("NISSAN", "Rogue", 2015, 105000), ("FORD", "Fusion", 2014, 120000)]


# ---------------------------------------------------------------------------------------------------------------------------- helpers
def record(msg: str) -> None:
    print(f"   RECORDED: {msg}", flush=True)


def sql(db: str, q: str) -> str:
    r = subprocess.run([str(PGS), "psql", "-d", db, "-At", "-F", "\t", "-c", q], capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError(f"psql failed: {r.stderr.strip()[:300]}")
    return r.stdout.strip()


def rows(db: str, q: str) -> list[list[str]]:
    out = sql(db, q)
    return [l.split("\t") for l in out.splitlines()] if out else []


def workers(*args: str) -> str:
    r = subprocess.run([str(WORKERS), *args], capture_output=True, text=True, timeout=300)
    return (r.stdout + r.stderr).strip()


def worker_pid(name: str) -> int | None:
    out = workers("pid", name)
    return int(out) if out.isdigit() else None


def est_path(make: str, model: str, year: int, km: int, as_of: str, lang: str = "en", extra: str = "") -> str:
    return f"/m/lab/vinprice/estimate?make={Q(make)}&model={Q(model)}&year={year}&mileage_km={km}&as_of={as_of}&lang={lang}{extra}"


def vin_path(vin: str, as_of: str, lang: str = "en", extra: str = "") -> str:
    return f"/m/lab/vinprice?vin={vin}&as_of={as_of}&lang={lang}{extra}"


def lookup(path: str, role: str = "expert", timeout: float = 240.0) -> dict:
    """Repeat a per-car request the way the kit does: a 202 is waited out (poll_after_ms) and the original request is repeated; 429 and 503 wait Retry-After."""
    t0 = time.time()
    seq: list[int] = []
    jobs: list[str] = []
    final = None
    while True:
        st, hd, data, rid = call(path, role, timeout=90)
        seq.append(st)
        b = jbody(data)
        if st == 200:
            final = (st, hd, data, rid)
            break
        if st == 202 and isinstance(b, dict):
            if b.get("job_id"):
                jobs.append(b["job_id"])
            time.sleep(min(2.0, max(0.5, b.get("poll_after_ms", 1500) / 1000)))
        elif st in (429, 503):
            time.sleep(min(5.0, float(hd.get("retry-after", 2))))
        else:
            final = (st, hd, data, rid)
            break
        if time.time() - t0 > timeout:
            final = (0, {}, b"", "-")
            break
    return {"final": final, "seq": seq, "jobs": jobs, "seconds": time.time() - t0}


def priced(body) -> bool:
    return (isinstance(body, dict) and body.get("ok") is True and not body.get("warming") and isinstance(body.get("targets"), dict)
            and (body["targets"].get("resale") or {}).get("ok") is True and isinstance(body.get("max_bid"), dict))


def direct(fn, **kw):
    """Call a library route handler as a function: the Query() defaults of its signature become plain defaults."""
    sig = inspect.signature(fn, eval_str=True)
    args = {}
    for n, p in sig.parameters.items():
        if n in kw:
            args[n] = kw[n]
        elif hasattr(p.default, "default") and p.default.__class__.__name__ in ("Query", "FieldInfo"):
            args[n] = p.default.default
        else:
            args[n] = p.default
    return fn(**args)


def canon(compare, raw: bytes, route: str) -> str:
    return hashlib.sha256(compare.canon_bytes(raw, route)).hexdigest()


def setup(args):
    base.SIGNER = base.Signer()
    base.PORT = int(os.environ.get("P28_PORT", "8198"))      # tools/ci/p28/app.sh: another package of the phase may hold 8199 while this one is verified
    meta = json.loads((Path(args.baseline) / "as_of.json").read_text())
    compare = load_module(Path(args.tools) / "compare.py", "p07_compare")
    return meta["explicit_as_of_vinprice"], compare


def ready_workers(db: str, want: int, timeout: float = 240) -> int:
    t0, n = time.time(), 0
    while time.time() - t0 < timeout:
        n = int(sql(db, "select count(*) from models.run where kind = 'estimate.worker' and status = 'running' and updated_at > now() - interval '40 seconds' "
                        "and summary->>'fits_ready' = 'true'") or 0)
        if n >= want:
            break
        time.sleep(1.0)
    return n


def job_row(db: str, jid: int) -> dict | None:
    out = sql(db, "select row_to_json(t) from (select status, attempts, coalesce(lease_owner, '') as owner, coalesce(error, '') as error, "
                  f"coalesce(result::text, '') as result, cancel_requested from ops.job where id = {jid}) t")
    return json.loads(out) if out else None


def wait_job(db: str, jid: int, want: tuple[str, ...], timeout: float) -> dict | None:
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = job_row(db, jid)
        if j and j["status"] in want:
            return j
        time.sleep(0.5)
    return job_row(db, jid)


def enqueue(db: str, kind: str, payload: dict, *, queue: str = "batch", caps: str = "'{}'", dedupe: str | None = None, max_attempts: int = 3) -> int:
    d = "NULL" if dedupe is None else f"'{dedupe}'"
    out = sql(db, f"select job_id from ops.enqueue('{kind}', '{queue}', '{json.dumps(payload)}'::jsonb, {d}, {caps}::text[], 0, {max_attempts}, NULL, 'p28-test', NULL)")
    return int(out.splitlines()[-1])


def events(db: str, jid: int) -> list[str]:
    return [r[0] for r in rows(db, f"select event from ops.job_event where job_id = {jid} order by id")]


# ---------------------------------------------------------------------------------------------------------------------------- warming
def mode_warming(args) -> int:
    asof, compare = setup(args)
    db = args.db
    head("warming: no estimate worker holds the fits -> 202 warming, never a price, and nothing is enqueued")
    r0 = sql(db, "select count(*) from ops.job")
    for name, path in (("estimate", est_path("TOYOTA", "Camry", 2015, 120000, asof)), ("vinprice", vin_path("4T1BF1FK2EU336816", asof))):
        st, hd, data, rid = call(path, "expert")
        b = jbody(data)
        check(f"{name}: 202 with status warming", st == 202 and isinstance(b, dict) and b.get("status") == "warming", f"http {st} {str(b)[:160]}")
        errs = validate("job-accepted.schema.json", b) if isinstance(b, dict) else ["not an object"]
        check(f"{name}: the 202 body is valid against job-accepted.schema.json", not errs, str(errs[:3]))
        check(f"{name}: reason_code is fits_loading", isinstance(b, dict) and b.get("reason_code") == "fits_loading", str(b)[:200])
        check(f"{name}: Retry-After equals retry_after_s", isinstance(b, dict) and hd.get("retry-after") == str(b.get("retry_after_s")), str(hd.get("retry-after")))
        check(f"{name}: result_url is the original request with as_of", isinstance(b, dict) and str(b.get("result_url", "")).startswith("/api/m/lab/vinprice") and f"as_of={asof}" in b.get("result_url", ""),
              str(b.get("result_url")))
        text = data.decode("utf-8", "replace")
        check(f"{name}: the body carries no price and no verdict", '"targets"' not in text and '"max_bid"' not in text and "cannot" not in text.lower(), text[:200])
        check(f"{name}: X-Request-Id is the request's", hd.get("x-request-id") == rid)
    check("no job was enqueued while no worker could run it", sql(db, "select count(*) from ops.job") == r0, f"{r0} -> {sql(db, 'select count(*) from ops.job')}")
    st, hd, data, rid = call(est_path("TOYOTA", "Camry", 2015, 120000, "banana"), "expert")
    base.envelope_ok(st, data, rid, 422, "as_of_invalid", "an as_of that is not a date is 422 as_of_invalid (before any job)")
    st, hd, data, rid = call(est_path("BOEING", "747", 2015, 120000, asof), "expert")
    b = jbody(data)
    check("a make that is not a car is answered at once, ok:false with the reason, no job and no warming", st == 200 and isinstance(b, dict) and b.get("ok") is False and "reason" in b, f"http {st} {str(b)[:160]}")
    return 1 if base.FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- main
def mode_main(args) -> int:
    asof, compare = setup(args)
    db = args.db
    head("0. preconditions: two estimate workers ready")
    n = ready_workers(db, 2, 240)
    check("two estimate workers report fits_ready (the API reads their state rows)", n >= 2, f"{n} ready")
    st, hd, data, rid = call("/readyz", None)
    check("the API is ready", st == 200)
    state_rows = rows(db, "select label, summary->>'loaded', summary->>'fitted', summary->>'rss_mb' from models.run where kind = 'estimate.worker' and status = 'running' order by label")
    for r in state_rows:
        record(f"estimate worker {r[0]}: fits loaded {r[1]}, fitted {r[2]}, RSS {r[3]} MB")
    check("every estimate worker loaded its fits from disk: 0 refits", all(r[2] in ("0", "") for r in state_rows) and all(int(r[1] or 0) >= 18 for r in state_rows), str(state_rows))

    head("1. the golden Camry through the compute path equals the P0.7 baseline")
    j0 = int(sql(db, "select coalesce(max(id), 0) from ops.job"))
    camry = est_path("TOYOTA", "Camry", 2015, 120000, asof)
    t0 = time.time()
    st, hd, data, rid = call(camry, "expert")
    first_s = time.time() - t0
    b = jbody(data)
    check("the first request is a 200 (computed inside the 2.5 s wait) or a valid 202 pending", st in (200, 202), f"http {st}")
    if st == 202:
        errs = validate("job-accepted.schema.json", b)
        check("the 202 body is valid against job-accepted.schema.json", not errs, str(errs[:3]))
        check("the 202 is pending with job_id, status_url /api/jobs/j<n>, kind price.estimate, queue estimate, Location and Retry-After",
              b.get("status") == "pending" and b.get("job_id", "").startswith("j") and b.get("status_url") == f"/api/jobs/{b.get('job_id')}" and b.get("kind") == "price.estimate"
              and b.get("queue") == "estimate" and hd.get("location") == b.get("status_url") and hd.get("retry-after") == str(b.get("retry_after_s")), str(b)[:240])
        check("the 202 came back after about the 2.5 s wait, not at once and not after a long time", 2.0 <= first_s <= 6.0, f"{first_s:.2f} s")
    res = lookup(camry)
    st, hd, data, rid = res["final"]
    check("the repeated request answers 200", st == 200, f"http {st}, sequence {res['seq']}")
    want = canon(compare, (Path(args.baseline) / "routes" / "vinprice_estimate.json").read_bytes(), "vinprice_estimate")
    got = canon(compare, data, "vinprice_estimate")
    check("the golden Camry (vinprice/estimate, baseline as_of) equals the baseline canonical hash through worker, cache and API", got == want, f"{got[:12]} vs baseline {want[:12]}")
    body = jbody(data)
    check("the answer is priced and not a warming answer", priced(body))
    check("X-Served-From is computed on the first 200 or cache when the 202 had already filled it", hd.get("x-served-from") in ("computed", "cache"), str(hd.get("x-served-from")))
    check("the facts headers ride on the 200 (X-Snapshot-Set-Id, X-Snapshot, X-Data-As-Of, X-As-Of)", all(hd.get(k) for k in ("x-snapshot-set-id", "x-snapshot", "x-data-as-of", "x-as-of")), str(sorted(hd)))
    st2, hd2, data2, rid2 = call(camry, "expert")
    check("the next request is a cache hit (X-Served-From: cache) with the same canonical body", st2 == 200 and hd2.get("x-served-from") == "cache" and canon(compare, data2, "vinprice_estimate") == want,
          f"http {st2} {hd2.get('x-served-from')}")
    t0 = time.time()
    lat = []
    for _ in range(20):
        t1 = time.time()
        call(camry, "expert")
        lat.append((time.time() - t1) * 1000)
    record(f"cache-hit latency of the golden Camry through the API: p50 {statistics.median(lat):.0f} ms, max {max(lat):.0f} ms over 20 requests")
    n_jobs = int(sql(db, f"select count(*) from ops.job where id > {j0} and kind = 'price.estimate'"))
    check("the Camry cost exactly one job", n_jobs == 1, f"{n_jobs} jobs")
    camry_job = rows(db, f"select id, attempts, status from ops.job where id > {j0} and kind = 'price.estimate' order by id")
    record(f"first request {first_s:.1f} s ({'200' if st in (200,) else '202'} first); job {camry_job}")
    cache_rows = int(sql(db, "select count(*) from models.estimate_cache"))
    check("one estimate_cache row exists, keyed by a 64-hex K, with the serving set id and fit_version", cache_rows >= 1 and int(sql(db, "select count(*) from models.estimate_cache where cache_key ~ '^[0-9a-f]{64}$' and fit_version <> '' and snapshot_set_id = (select snapshot_set_id from models.pointer where name = 'serving')")) == cache_rows)

    head("2. 8 simultaneous identical lookups of one car cost exactly 1 job")
    j1 = int(sql(db, "select coalesce(max(id), 0) from ops.job"))
    one = est_path("HONDA", "Civic", 2012, 150000, asof)
    barrier = threading.Barrier(8)

    def worker_one(_i):
        barrier.wait()
        return lookup(one)

    with cf.ThreadPoolExecutor(8) as ex:
        out = list(ex.map(worker_one, range(8)))
    finals = [o["final"][0] for o in out]
    check("all 8 came back 200", all(s == 200 for s in finals), str(finals))
    n_jobs = int(sql(db, f"select count(*) from ops.job where id > {j1} and kind = 'price.estimate'"))
    check("exactly 1 job was enqueued for the 8 identical requests", n_jobs == 1, f"{n_jobs} jobs")
    ids = {j for o in out for j in o["jobs"]}
    check("every 202 among them named the same job_id", len(ids) <= 1, str(ids))
    hashes = {canon(compare, o["final"][2], "vinprice_estimate") for o in out}
    check("the 8 answers are identical", len(hashes) == 1, str(len(hashes)))
    check("none of the answers says 'cannot value'", all(b"cannot_value" not in o["final"][2] and b"cannot value" not in o["final"][2].lower() for o in out))
    record(f"8 identical lookups: sequences {[o['seq'] for o in out]}, wall {max(o['seconds'] for o in out):.1f} s, job ids {sorted(ids)}")

    head("3. 8 different cars: 8 priced answers, some after a 202")
    j2 = int(sql(db, "select coalesce(max(id), 0) from ops.job"))
    barrier2 = threading.Barrier(8)

    def worker_car(i):
        mk, md, yr, km = CARS[i]
        barrier2.wait()
        return lookup(est_path(mk, md, yr, km + 1000 * (i + 1), asof))      # a mileage no earlier test used: every car is a miss

    t_all = time.time()
    with cf.ThreadPoolExecutor(8) as ex:
        out = list(ex.map(worker_car, range(8)))
    wall = time.time() - t_all
    bodies = [jbody(o["final"][2]) for o in out]
    check("all 8 came back 200", all(o["final"][0] == 200 for o in out), str([o["final"][0] for o in out]))
    check("all 8 are priced answers (ok, resale price, max bid)", all(priced(b) for b in bodies), str([(c[1], priced(b)) for c, b in zip(CARS, bodies)]))
    check("none says 'cannot value' or carries the library's warming flag", all(b"cannot_value" not in o["final"][2] and b"cannot value" not in o["final"][2].lower() and not (jbody(o["final"][2]) or {}).get("warming") for o in out))
    n_jobs = int(sql(db, f"select count(*) from ops.job where id > {j2} and kind = 'price.estimate'"))
    check("8 different cars made 8 jobs", n_jobs == 8, f"{n_jobs} jobs")
    first202 = sum(1 for o in out if o["seq"][0] == 202)
    check("some of them were answered through a 202 and then resolved (two workers, about 6 s each)", first202 >= 1, f"{first202} of 8")
    record(f"8 different cars: wall {wall:.1f} s with 2 estimate workers; first answer was a 202 for {first202}; per-car seconds {[round(o['seconds'], 1) for o in out]}; sequences {[o['seq'] for o in out]}")
    per_job = rows(db, f"select round(extract(epoch from (finished_at - started_at))::numeric, 1) from ops.job where id > {j2} and kind = 'price.estimate' order by id")
    record(f"per-lookup job time in the worker (started to finished): {[r[0] for r in per_job]} s (unmodified library; the auction predict is 504 single-row sklearn calls per car)")

    st, hd, d, rid = call("/m/ops/monitor", "admin")
    rt = (jbody(d) or {}).get("runtime") or {}
    record(f"API process after the per-car lookups above: RSS {rt.get('rss_mb')} MB, torch in sys.modules: {rt.get('torch_loaded')}, store generation {((rt.get('store') or {}).get('generation'))} "
           f"(the compute path imports no fit code: the library's own estimate module is imported for resolve and as_of checks only)")

    head("4. the compute path equals the library's own inline answer (a hand-described car and a VIN)")
    os.environ.setdefault("VINPRICE_WARM", "0")
    from platform_models import startup_assert
    startup_assert.enforce()
    from platform_models.worker import fits
    est = fits.import_library()
    rep = fits.load(allow_fit=False)           # the library answers inline=False only from fits this process holds: load them as an estimate worker does
    check("the test process loaded the champion fits from disk (the library's own handlers need them in memory)", rep.ok and rep.fitted == 0, str(rep.brief()))
    from demandlab import api as lib
    d_est = direct(lib.vinprice_estimate, make="NISSAN", model="Altima", year=2014, mileage_km=88000, as_of=asof, lang="en")
    a_est = lookup(est_path("NISSAN", "Altima", 2014, 88000, asof))["final"]
    check("estimate route: the API answer equals the library handler's answer (canonical hash)", a_est[0] == 200 and canon(compare, json.dumps(d_est).encode(), "vinprice_estimate") == canon(compare, a_est[2], "vinprice_estimate"),
          f"http {a_est[0]}")
    vin = "4T1BF1FK2EU336816"
    d_vin = direct(lib.vinprice, vin=vin, as_of=asof, lang="en")
    a_vin = lookup(vin_path(vin, asof))["final"]

    def no_notes(raw: bytes) -> bytes:
        """With the in-process resolver (platform_models.compat) a resolution note names the type of the database error the resolver met; this test process holds no
        database credential and the API does, so that one sentence can differ while every number, field and source is the same. Dropped from both sides then."""
        o = json.loads(raw)
        if importlib.util.find_spec("platform_models.compat") is not None and isinstance(o.get("resolution"), dict):
            o["resolution"].pop("notes", None)
        return json.dumps(o).encode()

    check("vinprice route: the API answer equals the library handler's answer for the baseline VIN (same resolver, same snapshot fallback)", a_vin[0] == 200
          and canon(compare, no_notes(json.dumps(d_vin, default=str).encode()), "vinprice") == canon(compare, no_notes(a_vin[2]), "vinprice"), f"http {a_vin[0]}")
    if a_vin[0] == 200:
        bv = jbody(a_vin[2])
        check("the VIN answer is priced and names the VIN", priced(bv) and (bv.get("resolution") or {}).get("vin") == vin, str((bv.get("resolution") or {}).get("resolved_by")))

    head("5. errors, early answers and keys")
    st, hd, data, rid = call(est_path("TOYOTA", "Camry", 2015, 120000, asof, extra="&year=1900"), "expert")
    check("a parameter outside the library's range is 422 validation_failed (same signature as the library)", st == 422 and (jbody(data) or {}).get("code") == "validation_failed", f"http {st}")
    st, hd, data, rid = call(est_path("TOYOTA", "Camry", 2015, 120000, "2020-01-01"), "expert")
    b = base.envelope_ok(st, data, rid, 422, "as_of_before_data", "an as_of inside the data is 422 as_of_before_data")
    st, hd, data, rid = call(vin_path("ZZZZZZZZZZZZZZZZZ", asof), "expert")
    b = jbody(data)
    check("a VIN nobody knows, with no overrides, is a 200 ok:false with the reason (no job)", st == 200 and isinstance(b, dict) and b.get("ok") is False and "Give make, model and year" in b.get("reason", ""), f"http {st} {str(b)[:160]}")
    st, hd, data, rid = call(est_path("BOEING", "747", 2015, 120000, asof), "expert")
    b = jbody(data)
    check("a make that is not a car is a 200 ok:false (the library's own early answer)", st == 200 and isinstance(b, dict) and b.get("ok") is False, f"http {st}")
    st, hd, data, rid = call(camry, None)
    check("an unsigned request is 401 (the compute routes sit behind the same guard)", st == 401)
    j3 = int(sql(db, "select coalesce(max(id), 0) from ops.job"))
    ka = lookup(est_path("TOYOTA", "Camry", 2015, 120000, asof, lang="ka"))["final"]
    n_new = int(sql(db, f"select count(*) from ops.job where id > {j3} and kind = 'price.estimate'"))
    check("lang is part of K (decision, keys.py): the same car in Georgian is its own job and its own cache row", ka[0] == 200 and n_new == 1, f"http {ka[0]}, {n_new} new jobs")
    record("DEVIATION from docs/contracts/jobs-202.md section 3: lang IS in K until P3.1 moves the sentences to codes; the contract's check 'a different lang is a cache hit' does not hold yet")
    def numbers(o, path="", out=None):
        out = {} if out is None else out
        if isinstance(o, bool):
            return out
        if isinstance(o, (int, float)):
            out[path] = o
        elif isinstance(o, dict):
            for k, v in o.items():
                if k not in ("timing_s", "fit_s"):
                    numbers(v, f"{path}/{k}", out)
        elif isinstance(o, list):
            for i, v in enumerate(o):
                numbers(v, f"{path}[{i}]", out)
        return out

    ba, bk = jbody(call(camry, "expert")[2]), jbody(ka[2])
    na, nk = numbers(ba), numbers(bk)
    differ = [p for p in sorted(set(na) | set(nk)) if na.get(p) != nk.get(p)]
    check("the English and the Georgian answer carry the same numbers (the contract's 'language changes sentences, never numbers' holds for the unmodified library)", not differ and len(na) > 100,
          f"{len(na)} numbers, differing at {differ[:6]}")
    record(f"English and Georgian answers: {len(na)} numeric leaves each, {len(differ)} differ; the text of reasons, caveats and verdicts is what differs (so lang stays in K)")

    head("6. the warm job loads the champion fits: zero refits")
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "vinprice.warm", "params": {}})
    b = jbody(data)
    check("POST /m/ops/jobs vinprice.warm is 202 pending", st == 202 and isinstance(b, dict) and b.get("status") == "pending" and b.get("kind") == "vinprice.warm", f"http {st} {str(b)[:200]}")
    if st == 202:
        jid = int(b["job_id"][1:])
        j = wait_job(db, jid, ("succeeded", "failed", "cancelled"), 400)
        check("the warm job succeeded (the batch worker ran it in a child process)", j is not None and j["status"] == "succeeded", str(j))
        res = json.loads(j["result"]) if j and j["result"] else {}
        check("zero refits: fitted 0, every fit loaded from disk", res.get("fitted") == 0 and (res.get("loaded") or 0) >= 18, str({k: res.get(k) for k in ("loaded", "fitted", "seconds", "how")}))
        record(f"warm job on the stage fits: {res}")
        run = rows(db, f"select id, status, summary->>'outcome' from models.run where job_id = {jid}")
        check("the warm job has a models.run row (succeeded)", bool(run) and run[0][1] == "succeeded", str(run))
        if run:
            n_ev = int(sql(db, f"select count(*) from models.run_event where run_id = {run[0][0]}"))
            check("and models.run_event rows (what the old progress.jsonl held)", n_ev >= 2, f"{n_ev} events")
        pr = json.loads(sql(db, f"select coalesce(progress::text, 'null') from ops.job where id = {jid}") or "null")
        check("the job's progress (fraction, step) was stored by the heartbeat or is final", pr is None or isinstance(pr, dict), str(pr))
    return 1 if base.FAILS else 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=("warming", "main", "kill", "restart", "jobs", "tailer", "load", "refit", "mismatch"))
    ap.add_argument("--db", required=True)
    ap.add_argument("--tools", default=str(PLATFORM / "tools" / "baseline"))
    ap.add_argument("--baseline", default=str(PLATFORM / "baseline"))
    a = ap.parse_args()
    if a.mode == "warming":
        fn = mode_warming
    elif a.mode == "main":
        fn = mode_main
    else:
        from tests.compute import integration_more as more
        fn = getattr(more, f"mode_{a.mode}")
    rc = fn(a)
    print(f"\n{a.mode}: " + ("ALL CHECKS PASSED" if rc == 0 and not base.FAILS else f"{len(base.FAILS)} CHECK(S) FAILED: " + "; ".join(base.FAILS[:6])))
    return 0 if rc == 0 and not base.FAILS else 1


if __name__ == "__main__":
    sys.exit(main())
