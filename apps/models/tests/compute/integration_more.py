"""The longer modes of tests/compute/integration.py: worker kill and requeue, restart, the batch and gpu workers, the tailer, the load measurement.

Imported by integration.py when one of these modes runs; the helpers (call, lookup, sql, workers ...) are the ones of that module.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import os
import subprocess
import threading
import time
from pathlib import Path

from tests.compute import integration as I
from tests.server import integration as base
from tests.server.integration import call, check, head, jbody, validate

PLATFORM = I.PLATFORM
EST_SETS = ["--set", "WORKER_LEASE_S=20", "--set", "WORKER_HEARTBEAT_S=5"]
BATCH_SETS = ["--set", "WORKER_LEASE_S=30", "--set", "WORKER_HEARTBEAT_S=5", "--set", "PLATFORM_TEST_KINDS=1"]


def start_estimate(db: str, name: str) -> str:
    return I.workers("start", "estimate", name, "--db", db, *EST_SETS)


def start_batch(db: str, extra: list[str] | None = None) -> str:
    return I.workers("start", "batch", "batch-1", "--db", db, *BATCH_SETS, *(extra or []))


def worker_state(db: str, name: str) -> dict | None:
    out = I.sql(db, "select row_to_json(t) from (select status, summary, updated_at from models.run where kind = 'estimate.worker' and label = "
                    f"'{name}' order by id desc limit 1) t")
    return json.loads(out) if out else None


def wait_ready(db: str, name: str, timeout: float = 120) -> float | None:
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = worker_state(db, name)
        if s and s["status"] == "running" and (s["summary"] or {}).get("fits_ready") is True:
            return time.time() - t0
        time.sleep(0.5)
    return None


# ---------------------------------------------------------------------------------------------------------------------------- kill
def mode_kill(args) -> int:
    asof, compare = I.setup(args)
    db = args.db
    head("kill: an estimate worker killed mid-job (kill -9) -> the job is taken over after the lease and completes once")
    check("two estimate workers are ready", I.ready_workers(db, 2, 120) >= 2)
    path = I.est_path("TOYOTA", "Camry", 2015, 131313, asof)
    j0 = int(I.sql(db, "select coalesce(max(id), 0) from ops.job"))
    st, hd, data, rid = call(path, "expert")
    b = jbody(data)
    check("the request is a 202 pending with a job id", st == 202 and isinstance(b, dict) and b.get("status") == "pending", f"http {st}")
    jid = int(b["job_id"][1:])
    j = I.wait_job(db, jid, ("running",), 20)
    check("the job is running on a worker", j is not None and j["status"] == "running" and j["owner"] != "", str(j))
    owner = j["owner"] if j else ""
    t_kill = time.time()
    out = I.workers("stop", owner, "--kill")
    j1 = I.job_row(db, jid)
    check(f"{owner} was killed (SIGKILL) while it held the job", j1 is not None and j1["status"] in ("running", "succeeded"), f"{out} / {j1}")
    still_running = j1 is not None and j1["status"] == "running"
    check("the job was still running when the worker died (lease not yet expired, nothing reported it)", still_running, str(j1))
    res = I.lookup(path, timeout=150)
    done_after = time.time() - t_kill
    check("the repeated request answers 200 with a priced answer after the takeover", res["final"][0] == 200 and I.priced(jbody(res["final"][2])), f"sequence {res['seq'][-4:]}")
    jf = I.job_row(db, jid)
    check("the job ended succeeded on its SECOND attempt, on the other worker", jf is not None and jf["status"] == "succeeded" and jf["attempts"] == 2 and jf["owner"] not in ("", owner),
          str(jf))
    ev = I.events(db, jid)
    check("the job events show the takeover: claimed, lease_expired, claimed again, succeeded exactly once", ev.count("claimed") == 2 and "lease_expired" in ev and ev.count("succeeded") == 1, str(ev))
    n_rows = int(I.sql(db, "select count(*) from models.estimate_cache where request->'car'->>'mileage_km' = '131313.0'"))
    check("exactly one cache row came out of it", n_rows == 1, f"{n_rows}")
    check("no second job was created for the request", int(I.sql(db, f"select count(*) from ops.job where id > {j0} and kind = 'price.estimate'")) == 1)
    I.record(f"kill -9 of {owner} at t0: the other worker finished the job {done_after:.1f} s later (lease 20 s, heartbeat 5 s): attempts {jf['attempts'] if jf else '?'}, events {ev}")
    print("   " + start_estimate(db, owner).splitlines()[-1], flush=True)
    check(f"{owner} was started again and is ready", wait_ready(db, owner, 120) is not None)
    return 1 if base.FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- restart
def mode_restart(args) -> int:
    asof, compare = I.setup(args)
    db = args.db
    head("restart: stop an estimate worker (SIGTERM) and start it again: ready again with zero refits")
    check("estimate-a is ready now", wait_ready(db, "estimate-a", 60) is not None)
    t0 = time.time()
    out = I.workers("stop", "estimate-a")
    stop_s = time.time() - t0
    check("estimate-a stopped on SIGTERM (idle: at once)", "stopped" in out and "SIGKILL" not in out, out)
    s = worker_state(db, "estimate-a")
    check("its state row says stopped (status succeeded, not ready) so the API stops counting on it", s is not None and s["status"] == "succeeded" and (s["summary"] or {}).get("fits_ready") is False, str(s)[:200])
    t1 = time.time()
    start_estimate(db, "estimate-a")
    ready_s = wait_ready(db, "estimate-a", 120)
    check("estimate-a is ready again", ready_s is not None)
    s = worker_state(db, "estimate-a")
    summ = (s or {}).get("summary") or {}
    check("zero refits after the restart: every fit loaded from disk", summ.get("fitted") == 0 and (summ.get("loaded") or 0) >= 18, str({k: summ.get(k) for k in ("loaded", "fitted", "rss_mb")}))
    I.record(f"estimate worker restart: stop {stop_s:.1f} s, start to ready {time.time() - t1:.1f} s (process start {t1 - t0 - stop_s:.1f} s), loaded {summ.get('loaded')}, fitted {summ.get('fitted')}, RSS {summ.get('rss_mb')} MB")
    camry = I.est_path("TOYOTA", "Camry", 2015, 120000, asof)
    st, hd, data, rid = call(camry, "expert")
    check("the golden Camry is still a cache hit after the restart (the cache is in Postgres, not in a process)", st == 200 and hd.get("x-served-from") == "cache", f"http {st} {hd.get('x-served-from')}")
    return 1 if base.FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- jobs
def mode_jobs(args) -> int:
    asof, compare = I.setup(args)
    db = args.db
    enq = lambda kind, payload, **kw: I.enqueue(db, kind, payload, **kw)   # noqa: E731

    head("A. batch: kill -9 mid-job -> another claim takes the job over once the lease has expired, and it completes (attempts 2)")
    jid = enq("test.sleep", {"seconds": 14})
    j = I.wait_job(db, jid, ("running",), 30)
    check("the job is running on batch-1", j is not None and j["status"] == "running" and j["owner"] == "batch-1", str(j))
    I.workers("stop", "batch-1", "--kill")
    t_kill = time.time()
    print("   " + start_batch(db).splitlines()[-1], flush=True)
    j = I.wait_job(db, jid, ("succeeded", "failed", "cancelled"), 120)
    took = time.time() - t_kill
    check("the job completed after the takeover", j is not None and j["status"] == "succeeded" and j["attempts"] == 2, str(j))
    ev = I.events(db, jid)
    check("events: claimed, lease_expired, claimed, succeeded (once)", ev.count("claimed") == 2 and "lease_expired" in ev and ev.count("succeeded") == 1, str(ev))
    I.record(f"batch kill -9: restarted worker finished the job {took:.1f} s after the kill (lease 30 s); events {ev}")

    head("B. batch: SIGTERM while a job runs -> the worker drains: the job finishes, then the process exits")
    jid = enq("test.sleep", {"seconds": 8})
    I.wait_job(db, jid, ("running",), 30)
    t0 = time.time()
    out = I.workers("stop", "batch-1")
    j = I.job_row(db, jid)
    check("batch-1 stopped without SIGKILL and the job it held SUCCEEDED (attempt 1)", "SIGKILL" not in out and j is not None and j["status"] == "succeeded" and j["attempts"] == 1, f"{out} / {j}")
    I.record(f"SIGTERM drain: the 8 s job finished and the worker exited {time.time() - t0:.1f} s after the signal")

    head("C. batch: SIGTERM and the drain time runs out -> the child is stopped, the job is handed back (queued), the worker exits")
    print("   " + start_batch(db, ["--set", "WORKER_DRAIN_S=4"]).splitlines()[-1], flush=True)
    jid = enq("test.child", {"seconds": 77})          # 77: unique among the host's own `sleep 60` loops (the watchdog), so the survivor check below is exact
    I.wait_job(db, jid, ("running",), 30)
    t0 = time.time()
    out = I.workers("stop", "batch-1")
    j = I.job_row(db, jid)
    took = time.time() - t0
    check("the worker exited after the drain time (4 s) without SIGKILL", "SIGKILL" not in out and took < 40, f"{out} in {took:.1f} s")
    check("the job was handed back: queued, with the store_unavailable text and no lease", j is not None and j["status"] == "queued" and j["error"].startswith("store_unavailable"), str(j))
    leftover = subprocess.run(["bash", "-c", "ps -eo pid,args | grep '[s]leep 77'"], capture_output=True, text=True).stdout.strip()
    check("the child process (sleep 77) did not survive the worker", leftover == "", leftover)
    I.sql(db, f"select ops.cancel({jid}, 'p28 test cleanup')")
    I.record(f"drain timeout: worker exit {took:.1f} s after SIGTERM with a 77 s child; job handed back")

    head("D. batch: a cancel requested while the job runs stops it at the next heartbeat; the job ends cancelled and the run row says so")
    print("   " + start_batch(db).splitlines()[-1], flush=True)
    jid = enq("test.sleep", {"seconds": 90})
    I.wait_job(db, jid, ("running",), 30)
    t0 = time.time()
    r = I.sql(db, f"select ops.cancel({jid}, 'p28 test')")
    j = I.wait_job(db, jid, ("cancelled", "succeeded", "failed"), 40)
    check("ops.cancel on a running job answers cancel_requested", r == "cancel_requested", r)
    check("the job ended CANCELLED within two heartbeats", j is not None and j["status"] == "cancelled", str(j))
    run = I.rows(db, f"select status, summary->>'outcome' from models.run where job_id = {jid}")
    check("its models.run row is cancelled", bool(run) and run[0][0] == "cancelled", str(run))
    I.record(f"cancel: stopped {time.time() - t0:.1f} s after the request (heartbeat 5 s)")

    head("E. capabilities: a job that needs `gpu` is never claimed by the batch worker; the gpu worker (granted gpu) claims it")
    jcap = enq("test.sleep", {"seconds": 1}, caps="'{gpu}'")
    time.sleep(8)
    j = I.job_row(db, jcap)
    check("the batch worker (no capabilities) left the gpu job queued, attempts 0", j is not None and j["status"] == "queued" and j["attempts"] == 0, str(j))
    print("   " + I.workers("start", "gpu", "gpu-1", "--db", db, *BATCH_SETS).splitlines()[-1], flush=True)
    jg = enq("test.gpu_sleep", {"seconds": 3}, queue="gpu", caps="'{gpu}'")
    j = I.wait_job(db, jg, ("succeeded", "failed"), 60)
    check("the gpu worker claimed and completed the gpu-queue job", j is not None and j["status"] == "succeeded" and j["owner"] == "gpu-1", str(j))
    j = I.job_row(db, jcap)
    check("and still left the batch-queue gpu job alone (it claims only queue gpu)", j is not None and j["status"] == "queued" and j["attempts"] == 0, str(j))
    I.sql(db, f"select ops.cancel({jcap}, 'p28 test cleanup')")
    hb = I.rows(db, "select worker, role, queues::text, capabilities::text from ops.worker_heartbeat order by worker")
    check("worker_heartbeat rows exist for the workers, with their roles and capabilities", any(r[0] == "gpu-1" and r[3] == "{gpu}" for r in hb) and any(r[0] == "batch-1" for r in hb), str(hb))
    I.workers("stop", "gpu-1")

    head("F. failures: retry with back-off until attempts are used; a non-retryable failure; run events")
    jid = enq("test.fail", {"code": "fit_failed", "retry": True, "delay_s": 1}, max_attempts=3)
    j = I.wait_job(db, jid, ("failed", "succeeded", "cancelled"), 90)
    ev = I.events(db, jid)
    check("a retryable failure is retried and ends failed after 3 attempts with the fit_failed text", j is not None and j["status"] == "failed" and j["attempts"] == 3 and j["error"].startswith("fit_failed"), str(j))
    check("events show two retry_scheduled", ev.count("retry_scheduled") == 2 and ev[-1] == "failed", str(ev))
    jid = enq("test.fail", {"code": "invalid_input", "retry": False})
    j = I.wait_job(db, jid, ("failed", "succeeded"), 30)
    check("a non-retryable failure ends failed on attempt 1", j is not None and j["status"] == "failed" and j["attempts"] == 1 and j["error"].startswith("invalid_input"), str(j))
    jid = enq("test.events", {"n": 6})
    j = I.wait_job(db, jid, ("succeeded", "failed"), 30)
    run = I.rows(db, f"select id, status, kind from models.run where job_id = {jid}")
    n_ev = int(I.sql(db, f"select count(*) from models.run_event where run_id = {run[0][0]}")) if run else 0
    check("a batch job leaves a models.run row (succeeded) and one run_event per event", j is not None and j["status"] == "succeeded" and bool(run) and run[0][1] == "succeeded" and n_ev == 6, f"{run} {n_ev}")
    jid = enq("nonexistent.kind", {})
    j = I.wait_job(db, jid, ("failed",), 30)
    check("a kind this worker does not know fails at once with a clear message (no retry loop)", j is not None and j["status"] == "failed" and j["attempts"] == 1 and "no handler" in j["error"], str(j))
    jid = enq("derive.chain", {})
    j = I.wait_job(db, jid, ("failed",), 30)
    check("derive.chain says it is not implemented before P3.3 instead of doing something else", j is not None and j["status"] == "failed" and "P3.3" in j["error"], str(j))
    jid = enq("backtest.market", {"params": {"derived": "derived/2026-10-11T09-07Z"}})
    j = I.wait_job(db, jid, ("failed",), 30)
    check("a backtest on the SERVING derived directory is refused (immutable once complete)", j is not None and j["status"] == "failed" and "immutable" in j["error"], str(j))
    jid = enq("backtest.market", {"params": {"derived": "../../etc"}})
    j = I.wait_job(db, jid, ("failed",), 30)
    check("a derived path outside the data root is refused", j is not None and j["status"] == "failed" and "invalid_input" in j["error"], str(j))
    jid = enq("backtest.vinprice", {"params": {"target": "resale"}})
    j = I.wait_job(db, jid, ("failed",), 30)
    check("backtest.vinprice without acknowledge_serving_write is refused", j is not None and j["status"] == "failed" and "acknowledge_serving_write" in j["error"], str(j))

    head("G. registry jobs on the batch role: the gates run; what must be refused is refused")
    jid = enq("registry.promote", {"snapshot_set_id": 9999})
    j = I.wait_job(db, jid, ("failed", "succeeded"), 60)
    check("promote of a set that does not exist fails with promote_gate_failed", j is not None and j["status"] == "failed" and j["error"].startswith("promote_gate_failed"), str(j))
    jid = enq("registry.rollback", {})
    j = I.wait_job(db, jid, ("failed", "succeeded"), 60)
    check("rollback with no previous set fails with promote_gate_failed and moves nothing", j is not None and j["status"] == "failed" and j["error"].startswith("promote_gate_failed"), str(j))
    ptr = I.sql(db, "select string_agg(name || '=' || snapshot_set_id, ',' order by name) from models.pointer")
    check("the pointer is unchanged by the refused jobs", ptr == "serving=1", ptr)
    jid = enq("registry.promote", {"snapshot_set_id": 1, "note": "p28: promoting the serving set again records the gate results and moves nothing"})
    t0 = time.time()
    j = I.wait_job(db, jid, ("failed", "succeeded"), 900)
    check("promote of the serving set again runs every gate (integrity, freshness, rowcount, golden, fits, unchanged) and succeeds", j is not None and j["status"] == "succeeded", str(j)[:400])
    gates = (json.loads(j["result"]).get("gates") or {}) if j and j["result"] else {}
    check("all six gates passed in the result", len(gates) == 6 and all(gates.values()), str(gates))
    I.record(f"registry.promote job (golden gate on the staged library, serving set re-promoted): {time.time() - t0:.0f} s, result {j['result'][:300] if j else None}")
    ptr = I.sql(db, "select string_agg(name || '=' || snapshot_set_id, ',' order by name) from models.pointer")
    check("the pointer is still serving=1", ptr == "serving=1", ptr)
    return 1 if base.FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- tailer
def mode_tailer(args) -> int:
    asof, compare = I.setup(args)
    db = args.db
    head("tailer: progress.jsonl -> models.run and models.run_event, idempotent, torn lines wait, a rotated file is read from its start")
    rel = "scratch-p28/progress-test.jsonl"
    f = Path.home() / "platform" / "data" / rel
    f.parent.mkdir(parents=True, exist_ok=True)
    run1 = "vinprice-1792000000-4242"

    def line(**kw) -> str:
        return json.dumps({"t": "2026-10-20T12:00:00+00:00", "run": run1, "kind": "vinprice", **kw}) + "\n"

    f.write_text(line(ev="run_start", approaches=["a", "b"], origins=3) + line(ev="fit", approach="a", origin="2026-01-01", status="fitted", sec=1.5)
                 + line(ev="fit", approach="b", origin="2026-01-01", status="failed", sec=0.2, error="boom"))
    torn = line(ev="approach_done", approach="a", sec=3.0)
    with f.open("a") as fh:
        fh.write(torn[:20])                                     # a torn last line: the writer is mid-write
    print("   " + I.workers("start", "tailer", "tailer-1", "--db", db, "--set", "TAILER_FILES=" + rel).splitlines()[-1], flush=True)
    time.sleep(6)
    n = int(I.sql(db, "select count(*) from models.run_event e join models.run r on r.id = e.run_id where r.label = '" + run1 + "'"))
    check("three complete lines were stored, the torn one was not", n == 3, f"{n} events")
    r = I.rows(db, f"select kind, status, params::text from models.run where label = '{run1}'")
    check("one models.run row for the library run: kind progress.vinprice, running, params from run_start", len(r) == 1 and r[0][0] == "progress.vinprice" and r[0][1] == "running" and "origins" in r[0][2], str(r))
    w = I.rows(db, f"select level, event from models.run_event e join models.run r on r.id = e.run_id where r.label = '{run1}' order by e.id")
    check("the failed fit is a warn event", [x[0] for x in w] == ["info", "info", "warn"], str(w))
    with f.open("a") as fh:
        fh.write(torn[20:])
        fh.write(line(ev="run_done", sec=9.9, tag="vinprice_new", scored=2))
    time.sleep(5)
    n = int(I.sql(db, "select count(*) from models.run_event e join models.run r on r.id = e.run_id where r.label = '" + run1 + "'"))
    st = I.sql(db, f"select status from models.run where label = '{run1}'")
    check("the completed line and run_done were picked up; the run is succeeded", n == 5 and st == "succeeded", f"{n} events, status {st}")
    I.workers("stop", "tailer-1")
    print("   " + I.workers("start", "tailer", "tailer-1", "--db", db, "--set", "TAILER_FILES=" + rel).splitlines()[-1], flush=True)
    time.sleep(6)
    n2 = int(I.sql(db, "select count(*) from models.run_event e join models.run r on r.id = e.run_id where r.label = '" + run1 + "'"))
    check("a restart stores nothing twice (the unique index on run_id, src, src_offset)", n2 == 5, f"{n2} events")
    run2 = "backtest-1792000100-4343"
    f.write_text(json.dumps({"t": "2026-10-20T12:05:00+00:00", "run": run2, "kind": "backtest", "ev": "run_start", "grain": "market"}) + "\n")
    time.sleep(6)
    n3 = int(I.sql(db, f"select count(*) from models.run_event e join models.run r on r.id = e.run_id where r.label = '{run2}'"))
    check("a file that became smaller (rotated) is read from its start", n3 == 1, f"{n3}")
    I.workers("stop", "tailer-1")
    f.unlink(missing_ok=True)
    return 1 if base.FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- refit
def app_ctl(*args: str) -> str:
    r = subprocess.run([str(PLATFORM / "tools" / "ci" / "p28" / "app.sh"), *args], capture_output=True, text=True, timeout=400)
    return (r.stdout + r.stderr).strip()


def mode_refit(args) -> int:
    """The warm job REFITS when the fit key no longer matches the files. Runs the whole stack on the scratch library and data root of refit-env.sh (a library copy whose
    source hash differs by one comment line), against the scratch database. Everything of the main stack is stopped first and not restarted."""
    asof, compare = I.setup(args)
    db = args.db
    lab, data = os.environ.get("P28_LAB"), os.environ.get("P28_DATA")
    head("refit: fits missing (code hash differs) -> the estimate worker asks for the warm job, the API says warming, the batch worker REFITS, then answers are priced; a second warm refits nothing")
    check("P28_LAB and P28_DATA name the scratch library and data root (tools/ci/p28/refit-env.sh create)", bool(lab) and bool(data) and "p28lab" in lab and "scratch-p28" in data, f"{lab} {data}")
    I.workers("stopall")
    app_ctl("stop")
    print("   " + app_ctl("start", "--db", db, "--lab", lab).splitlines()[-1], flush=True)
    t0 = time.time()
    while time.time() - t0 < 180:
        if call("/readyz", None)[0] == 200:
            break
        time.sleep(2)
    check("the API (scratch library) is ready", call("/readyz", None)[0] == 200)
    common = ["--db", db, "--lab", lab, "--data", data]
    print("   " + I.workers("start", "estimate", "estimate-a", *common, *EST_SETS).splitlines()[-1], flush=True)
    t0 = time.time()
    s = None
    while time.time() - t0 < 120:
        s = worker_state(db, "estimate-a")
        if s and isinstance((s["summary"] or {}).get("warm_job"), int):
            break
        time.sleep(1)
    summ = (s or {}).get("summary") or {}
    check("the estimate worker is NOT ready: its fits are missing (every key differs from the files)", summ.get("fits_ready") is False and summ.get("reason") == "fits_missing" and len(summ.get("missing") or []) >= 18,
          str({k: summ.get(k) for k in ("fits_ready", "reason", "missing")})[:300])
    wjob = summ.get("warm_job")
    check("it asked for the warm job (vinprice.warm on queue batch, deduplicated per serving set and code stamp)", isinstance(wjob, int), str(summ.get("warm_job")))
    row = I.rows(db, f"select kind, queue, status, requested_by, dedupe_key from ops.job where id = {wjob}")
    check("the job row is a vinprice.warm job queued on batch by worker:estimate-a", bool(row) and row[0][0] == "vinprice.warm" and row[0][1] == "batch" and row[0][3] == "worker:estimate-a", str(row))
    camry = I.est_path("TOYOTA", "Camry", 2015, 120000, asof)
    st, hd, data_b, rid = call(camry, "expert")
    b = jbody(data_b)
    check("the API answers 202 warming (fits_loading) and names the warm job", st == 202 and isinstance(b, dict) and b.get("status") == "warming" and b.get("job_id") == f"j{wjob}" and b.get("kind") == "vinprice.warm"
          and b.get("queue") == "batch" and b.get("reason_code") == "fits_loading", f"http {st} {str(b)[:240]}")
    check("the warming body is valid against job-accepted.schema.json and carries no price", not validate("job-accepted.schema.json", b) and b"targets" not in data_b, str(validate("job-accepted.schema.json", b)))
    n_est = int(I.sql(db, "select count(*) from ops.job where kind = 'price.estimate'"))
    check("no price job was enqueued while warming", n_est == 0, f"{n_est}")
    print("   " + I.workers("start", "batch", "batch-1", *common, "--set", "WORKER_LEASE_S=120", "--set", "WORKER_HEARTBEAT_S=10").splitlines()[-1], flush=True)
    t0 = time.time()
    j = I.wait_job(db, wjob, ("succeeded", "failed", "cancelled"), 2400)
    cold_s = time.time() - t0
    check("the warm job succeeded (it refitted the champion fits in a child process)", j is not None and j["status"] == "succeeded", str(j)[:400])
    res = json.loads(j["result"]) if j and j["result"] else {}
    check("it FITTED the fits (fitted >= 18, loaded 0): a cold fit", (res.get("fitted") or 0) >= 18, str({k: res.get(k) for k in ("loaded", "fitted", "seconds", "how")}))
    I.record(f"COLD FIT of the champion set on stage data (unmodified library, batch worker, cores 8-39): job {cold_s:.0f} s wall, child {res.get('seconds')} s, fitted {res.get('fitted')}, RSS {res.get('rss_mb')} MB; registered {res.get('registered')}")
    check("the new fits were registered after the refit (registry adopt)", (res.get("registered") or {}).get("ok") is True and (res.get("registered") or {}).get("inserted", 0) >= 18, str(res.get("registered")))
    ready_s = wait_ready(db, "estimate-a", 180)
    check("the estimate worker became ready on its own (it looks for the fits every 10 s)", ready_s is not None)
    res2 = I.lookup(camry, timeout=120)
    st, hd, data_c, rid = res2["final"]
    check("a priced answer through the compute path after the warm", st == 200 and I.priced(jbody(data_c)), f"http {st} sequence {res2['seq']}")
    def no_code(raw: bytes) -> bytes:       # the body carries code.loaded and code.on_disk (the library's source digest): the scratch copy differs by one comment line, so those two differ by design
        o = json.loads(raw)
        o.pop("code", None)
        return json.dumps(o).encode()

    want = I.canon(compare, no_code((Path(args.baseline) / "routes" / "vinprice_estimate.json").read_bytes()), "vinprice_estimate")
    got = I.canon(compare, no_code(data_c), "vinprice_estimate")
    check("the golden Camry from REFITTED fits equals the P0.7 baseline in every number (only the body's code.* source digest differs, by design of the scratch copy)", got == want, f"{got[:12]} vs {want[:12]}")
    I.record("the refit reproduces the baseline numbers exactly: the fits made by this run (staged copy, batch worker) and the fits the live process made give the same Camry answer")
    print("   " + I.workers("stop", "batch-1").splitlines()[-1], flush=True)
    print("   " + I.workers("start", "batch", "batch-1", *common, "--set", "WORKER_LEASE_S=120", "--set", "WORKER_HEARTBEAT_S=10").splitlines()[-1], flush=True)
    st, hd, data_d, rid = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "vinprice.warm", "params": {}})
    b = jbody(data_d)
    check("a second warm job is accepted", st == 202, f"http {st}")
    if st == 202:
        j2 = I.wait_job(db, int(b["job_id"][1:]), ("succeeded", "failed", "cancelled"), 600)
        r2 = json.loads(j2["result"]) if j2 and j2["result"] else {}
        check("after the refit, a restart and a second warm job refit NOTHING: fitted 0, every fit loaded from disk", j2 is not None and j2["status"] == "succeeded" and r2.get("fitted") == 0 and (r2.get("loaded") or 0) >= 18,
              str({k: r2.get(k) for k in ("loaded", "fitted", "seconds")}))
        I.record(f"second warm after the refit: {r2.get('seconds')} s, fitted {r2.get('fitted')}, loaded {r2.get('loaded')}")
    I.workers("stopall")
    app_ctl("stop")
    return 1 if base.FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- load
LIGHT = ["/m/lab/meta", "/m/lab/leaderboard?grain=market&supply=actual&since=2024-01-01", "/m/lab/regime", "/m/lab/policy",
         "/m/lab/price?unit=TOYOTA%20Camry%20%5BXV50%5D&year=2015&mileage=120000&asof=2026-10-12&lang=en", "/m/lab/series?grain=market&key=all"]


def probe(seconds: float, rate: float, stop: threading.Event | None = None) -> dict:
    """Light-route requests at about `rate` per second from 4 threads; latencies in ms."""
    lat: list[float] = []
    codes: dict[int, int] = {}
    lock = threading.Lock()
    t_end = time.time() + seconds
    interval = 4.0 / rate

    def run(k: int) -> None:
        i = k
        while time.time() < t_end and not (stop is not None and stop.is_set()):
            t0 = time.perf_counter()
            st, hd, data, rid = call(LIGHT[i % len(LIGHT)], "expert", timeout=30)
            ms = (time.perf_counter() - t0) * 1000
            with lock:
                lat.append(ms)
                codes[st] = codes.get(st, 0) + 1
            i += 4
            time.sleep(max(0.0, interval - ms / 1000))

    with cf.ThreadPoolExecutor(4) as ex:
        list(ex.map(run, range(4)))
    lat.sort()
    q = lambda p: lat[min(len(lat) - 1, int(p * len(lat)))] if lat else float("nan")   # noqa: E731
    return {"n": len(lat), "p50": q(0.50), "p95": q(0.95), "p99": q(0.99), "max": lat[-1] if lat else float("nan"), "codes": codes}


def mode_load(args) -> int:
    asof, compare = I.setup(args)
    db = args.db
    head("load: light-route latency through the API while a market backtest runs niced on cores 8-39 (RECORDED; the 150 ms target is enforced in P4.2)")
    root = Path.home() / "platform" / "data" / "scratch-p28" / "d-bt"
    check("the scratch derived copy exists (a backtest never writes into the serving derived directory)", (root / "panel_market.parquet").exists(), str(root))
    idle = probe(20, 20)
    I.record(f"idle: {idle['n']} light requests in 20 s: p50 {idle['p50']:.0f} ms, p95 {idle['p95']:.0f} ms, p99 {idle['p99']:.0f} ms, max {idle['max']:.0f} ms, codes {idle['codes']}")
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "backtest.market", "params": {"derived": "scratch-p28/d-bt", "paths": 4000, "tag_suffix": "p28load"}})
    b = jbody(data)
    check("POST /m/ops/jobs backtest.market is 202", st == 202 and isinstance(b, dict) and b.get("kind") == "backtest.market", f"http {st} {str(b)[:200]}")
    jid = int(b["job_id"][1:])
    j = I.wait_job(db, jid, ("running",), 60)
    check("the batch worker runs it", j is not None and j["status"] == "running", str(j))
    stop = threading.Event()
    res: dict = {}

    def waiter() -> None:
        res["job"] = I.wait_job(db, jid, ("succeeded", "failed", "cancelled"), 600)
        stop.set()

    th = threading.Thread(target=waiter)
    th.start()
    t0 = time.time()
    busy = probe(240, 20, stop)
    th.join()
    during_s = time.time() - t0
    ps = subprocess.run(["bash", "-c", "ps -eo pid,ni,pcpu,rss,args | grep '[d]emandlab.backtest' | cut -c1-120"], capture_output=True, text=True).stdout.strip()
    I.record(f"during the backtest ({during_s:.0f} s, child at {ps or 'finished'}): {busy['n']} light requests: p50 {busy['p50']:.0f} ms, p95 {busy['p95']:.0f} ms, p99 {busy['p99']:.0f} ms, max {busy['max']:.0f} ms, codes {busy['codes']}")
    j = res.get("job")
    check("the backtest job succeeded (a niced child process on cores 8-39, run rows and events kept)", j is not None and j["status"] == "succeeded", str(j)[:300])
    I.record(f"light-route p95 {busy['p95']:.0f} ms during the backtest versus {idle['p95']:.0f} ms idle; the plan's target is 150 ms (P4.2); this is the UNMODIFIED library: {'within' if busy['p95'] < 150 else 'OVER'} the target")
    check("no light request failed (no 429, no 5xx) during the backtest", set(busy["codes"]) <= {200}, str(busy["codes"]))
    run = I.rows(db, f"select id, status from models.run where job_id = {jid}")
    n_ev = int(I.sql(db, f"select count(*) from models.run_event where run_id = {run[0][0]}")) if run else 0
    check("the backtest has a models.run row (succeeded) and events (its output lines)", bool(run) and run[0][1] == "succeeded" and n_ev >= 3, f"{run} {n_ev}")
    cells = list((root / "backtest").glob("cells_market*p28load*.parquet"))
    check("it wrote its cells into the SCRATCH copy only", bool(cells), str([c.name for c in cells]))
    return 1 if base.FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- mismatch
def flip_pointer(db: str, current: int, target: int) -> None:
    """serving moves to `target` and the old serving set becomes 'previous', in one transaction (what models.promote_set does)."""
    I.sql(db, f"INSERT INTO models.pointer (name, snapshot_set_id, note) VALUES ('previous', {current}, 'p2 review scratch flip') "
              f"ON CONFLICT (name) DO UPDATE SET snapshot_set_id = EXCLUDED.snapshot_set_id, note = EXCLUDED.note, updated_at = now(); "
              f"UPDATE models.pointer SET snapshot_set_id = {target}, note = 'p2 review scratch flip', updated_at = now() WHERE name = 'serving'")


def mode_mismatch(args) -> int:
    """A serving set the library cannot serve (the scratch ALIAS set: its labels are not the newest directories by name). The estimate workers refuse it
    (pointer_mismatch). Review finding: the API then answered 202 warming forever, and a registry.rollback job could move the pointer to such a set.
    Wanted: a loud 503 models_unavailable (reason pointer_mismatch), the worker state in the open, and a rollback job that refuses."""
    asof, compare = I.setup(args)
    db = args.db
    head("mismatch: the pointer names a set the library cannot serve -> no silent warming, and a rollback to such a set is refused")
    check("estimate-a is ready on the original serving set", wait_ready(db, "estimate-a", 120) is not None)
    orig = int(I.sql(db, "select snapshot_set_id from models.pointer where name = 'serving'"))
    alias = int(I.sql(db, "select id from models.snapshot_set where derived_id = (select id from models.snapshot where label like 'p28-alias-%' limit 1)"))
    check("the scratch database has the alias set to flip to", alias != orig, f"{orig} {alias}")

    flip_pointer(db, orig, alias)
    t0 = time.time()
    s = None
    while time.time() - t0 < 90:
        s = worker_state(db, "estimate-a")
        if s and (s["summary"] or {}).get("reason") == "pointer_mismatch":
            break
        time.sleep(1)
    summ = (s or {}).get("summary") or {}
    check("the estimate worker says why: reason pointer_mismatch (not ready)", summ.get("reason") == "pointer_mismatch" and summ.get("fits_ready") is False, str({k: summ.get(k) for k in ("fits_ready", "reason")}))
    time.sleep(8)       # the API's own store follows the pointer (poll or NOTIFY) and builds the new store side by side
    n_jobs = int(I.sql(db, "select count(*) from ops.job where kind = 'price.estimate'"))
    path = I.est_path("TOYOTA", "Camry", 2015, 124242, asof)
    st, hd, data, rid = call(path, "expert")
    b = jbody(data)
    check("REPRO the API does NOT say 202 warming for a state that never ends: it answers 503 models_unavailable", st == 503 and isinstance(b, dict) and b.get("code") == "models_unavailable", f"http {st} {str(b)[:240]}")
    check("the answer names the reason (pointer_mismatch) and still follows the error envelope", st == 503 and not validate("error.schema.json", b) and "pointer_mismatch" in json.dumps(b), str(b)[:240])
    check("no job was enqueued for it", int(I.sql(db, "select count(*) from ops.job where kind = 'price.estimate'")) == n_jobs)

    flip_pointer(db, alias, orig)       # back: serving = original, previous = alias
    check("estimate-a is ready again once the pointer is back", wait_ready(db, "estimate-a", 120) is not None)
    jid = I.enqueue(db, "registry.rollback", {})
    j = I.wait_job(db, jid, ("succeeded", "failed", "cancelled"), 120)
    now_serving = int(I.sql(db, "select snapshot_set_id from models.pointer where name = 'serving'"))
    if now_serving != orig:
        flip_pointer(db, now_serving, orig)       # undo what an unfixed worker did, so the rest of the run is sane
    check("REPRO a registry.rollback to a set the library would not serve FAILS, naming the reason", j is not None and j["status"] == "failed" and "promote_gate_failed" in (j["error"] or "") and "not served" in (j["error"] or "").lower(), str(j)[:300])
    check("and the pointer did not move", now_serving == orig, f"serving {now_serving}, expected {orig}")
    return 1 if base.FAILS else 0
