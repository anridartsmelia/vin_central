"""The golden gate of promote(): the numbers a serving set must reproduce before the pointer may move to it.

Two halves, so that the judgement can be tested without paying for the measurement:

  collect()   HEAVY. Runs inside the staged library (PYTHONPATH precedence, startup assert first), in-process, no port opened:
                the engine's own golden Camry from the price-engine package, the Lab price route for the Camry [XV50] 2015 /
                120,000 km, the three champions (resale, new, auction) and the market policy pick through demandlab.api, and the
                warehouse snapshot's assertions through DuckDB. It also records which library state it measured (the derived and
                central directories the library resolved), which fit pickles the library actually loaded, and whether any fit
                was written. Output: an `actuals` document.
  evaluate()  PURE. Compares an `actuals` document with the expected numbers: golden_spec.json (the numbers the plan names), the
                library's golden/price_assertions.json (the other ten numbers of the engine Camry) and golden/snapshot_assertions.json
                (the 16 snapshot assertions). Altering a number in any of them makes the gate fail; `--actuals-in` re-judges a
                recorded measurement against an altered copy in seconds.

    python -m platform_models.registry.golden --derived L --central L [--warehouse L] [--spec F] [--golden-dir D] [--package D]
                                              [--out F] [--actuals-out F] [--actuals-in F]

Exit 0 gate passed, 1 gate failed (the reasons are in the output), 3 the library does not serve the set asked about (the numbers
would not be about that set: fail closed), 78 startup assert refused the environment.

Hard checks block; `drift` checks of the snapshot assertions are values measured on 2026-09-23 that the warehouse may legitimately
have moved away from (the library's own words: "information, not a bug"). They are reported and counted, never blocking.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_SPEC = HERE / "golden_spec.json"
EXIT_REFUSED_SET = 3


def _get(d, path: str):
    for k in path.split("."):
        d = d.get(k) if isinstance(d, dict) else None
    return d


# ---------------------------------------------------------------------------------------------------------------- judge (pure)
def judge(c: dict, actual) -> bool:
    """The library's own comparison (demandlab.snapshot.verify): min, exact or tolerance."""
    try:
        a = float(actual)
    except (TypeError, ValueError):
        return False
    if math.isnan(a):
        return False
    exp, tol = c.get("expected"), c.get("tolerance")
    if c.get("compare") == "min":
        return a >= exp
    if c.get("compare") == "exact":
        return a == exp
    return abs(a - exp) <= (tol or 0)


def evaluate(spec: dict, actuals: dict, golden_dir: Path, expect: dict | None = None) -> dict:
    """Judge a measurement. `expect` = {"derived": label, "central": label, "warehouse": label|None}: the set being promoted."""
    checks: list[dict] = []

    def chk(name, actual, expected, tol=0.0, *, exact=False, kind="hard"):
        if exact:
            ok = actual == expected
        else:
            try:
                ok = actual is not None and abs(float(actual) - float(expected)) <= float(tol)
            except (TypeError, ValueError):
                ok = False
        checks.append({"name": name, "kind": kind, "ok": bool(ok), "actual": actual, "expected": expected, "tolerance": tol})

    lib = actuals.get("library") or {}
    if expect:
        chk("library.derived", lib.get("derived"), expect.get("derived"), exact=True)
        chk("library.central", lib.get("central"), expect.get("central"), exact=True)
    # the engine's own golden Camry
    got = actuals.get("engine_golden") or {}
    try:
        pa = json.loads((golden_dir / "price_assertions.json").read_text())
        for c in pa["golden_camry"]:
            chk(f"engine.{c['name']}", got.get(c["name"]), c["expected"], c["tolerance"])
    except (OSError, ValueError, KeyError) as e:
        chk("engine.price_assertions.json", f"unreadable: {e}", "readable", exact=True)
    s3 = got.get("s3")
    chk("engine.s3_rounded_dollars", round(s3) if isinstance(s3, (int, float)) else None, spec["engine_golden_camry"]["s3_rounded_dollars"])
    lp = spec["lab_price"]
    chk("lab.price_central", (actuals.get("lab_price") or {}).get("central"), lp["expected"], lp.get("tolerance", 0))
    ch = actuals.get("champions") or {}
    for t, want in spec["champions"].items():
        chk(f"champion.{t}", ch.get(t), want, exact=True)
    chk("policy.market_pick", actuals.get("policy_pick"), spec["policy_pick"], exact=True)
    if spec.get("estimate"):
        est = actuals.get("estimate") or {}
        chk("estimate.http_ok", [est.get("http"), est.get("ok")], [200, True], exact=True)
        for t, want in spec["champions"].items():
            chk(f"estimate.champion.{t}", (est.get("champions") or {}).get(t), want, exact=True)
    # the snapshot assertions of the warehouse snapshot
    snap = actuals.get("snapshot_checks")
    n_hard = n_drift = n_total = 0
    try:
        sa = json.loads((golden_dir / "snapshot_assertions.json").read_text())["checks"]
    except (OSError, ValueError, KeyError) as e:
        sa = []
        chk("snapshot.snapshot_assertions.json", f"unreadable: {e}", "readable", exact=True)
    if snap is None:
        chk("snapshot.assertions_ran", "no warehouse snapshot in the set", "ran", exact=True)
    else:
        by = {x["name"]: x["actual"] for x in snap}
        chk("snapshot.assertion_count", len(sa), spec["snapshot_assertions"]["count"], exact=True)
        for c in sa:
            n_total += 1
            ok = judge(c, by.get(c["name"]))
            kind = c.get("kind", "hard")
            checks.append({"name": f"snapshot.{c['name']}", "kind": kind, "ok": bool(ok), "actual": by.get(c["name"]),
                           "expected": c.get("expected"), "tolerance": c.get("tolerance") if c.get("compare") != "min" else ">= expected"})
            if not ok:
                n_hard += kind == "hard"
                n_drift += kind != "hard"
        for name, ok in sorted((actuals.get("snapshot_file_integrity") or {}).items()):
            checks.append({"name": f"snapshot.sha256.{name}", "kind": "hard", "ok": bool(ok), "actual": "match" if ok else "MISMATCH",
                           "expected": "match", "tolerance": 0})
    fits = actuals.get("fits") or {}
    chk("fits.none_written", len(fits.get("written") or []), 0, exact=True)
    hard_failed = [c for c in checks if c["kind"] == "hard" and not c["ok"]]
    drift = [c for c in checks if c["kind"] != "hard" and not c["ok"]]
    return {
        "ok": not hard_failed, "n_checks": len(checks), "hard_failed": [c["name"] for c in hard_failed],
        "drift": [c["name"] for c in drift], "snapshot_assertions": {"total": n_total, "hard_failed": n_hard, "drift": n_drift},
        "checks": checks,
    }


# ---------------------------------------------------------------------------------------------------------------- measure (heavy)
def _fit_files(root: Path) -> dict:
    out = {}
    for p in root.rglob("*.pkl"):
        try:
            st = p.stat()
            out[str(p)] = (st.st_size, st.st_mtime_ns)
        except OSError:
            pass
    return out


def collect(*, warehouse: str | None, package: Path, spec: dict, progress=print) -> dict:
    """Measure the staged library. Must run in the staged environment; the startup assert is the first thing it does."""
    os.environ.setdefault("VINPRICE_WARM", "0")
    os.environ.setdefault("VIN_ORACLE_URL", "http://127.0.0.1:9")
    from platform_models import startup_assert
    startup_assert.enforce()
    import demandlab.config as cfg
    data_root = Path(os.path.realpath(cfg.DATA_DIR))
    from fastapi.testclient import TestClient
    from demandlab import api
    from demandlab import price_backtest as pb
    from demandlab.vinprice import estimate as est
    from demandlab.vinprice.snap import latest as vp_latest

    t0 = time.time()
    snap = vp_latest()
    out: dict = {"measured_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                 "library": {"derived": api._latest().name, "central": snap.central.name, "vp_derived": snap.derived.name,
                             "data_root": str(data_root)}}
    before = _fit_files(data_root)
    loaded: set[str] = set()
    orig_load = est._load

    def traced(f):
        r = orig_load(f)
        if r is not None:
            try:
                loaded.add(str(Path(os.path.realpath(f)).relative_to(data_root)))
            except ValueError:
                loaded.add(str(f))
        return r
    est._load = traced

    got = pb.golden_camry(Path(package))
    out["engine_golden"] = {k: (float(v) if isinstance(v, (int, float)) else v) for k, v in got.items()}
    client = TestClient(api.app, raise_server_exceptions=False)

    def get(path: str):
        t = time.time()
        r = client.get(path)
        while b'"warming":true' in r.content and time.time() - t < 900:
            time.sleep(10)
            r = client.get(path)
        return r

    meta = get("/api/meta")
    asof = (meta.json() or {}).get("asof") if meta.status_code == 200 else None
    out["meta_asof"] = asof
    lp = spec["lab_price"]
    r = get(lp["route"].replace("{SNAP}", str(asof)))
    out["lab_price"] = {"http": r.status_code, "central": _get(r.json(), lp["field"]) if r.status_code == 200 else None, "asof": asof}
    champs = {}
    for t in spec["champions"]:
        r = get(f"/api/vinprice/leaderboard?target={t}")
        lb = (r.json().get("leaderboard") or []) if r.status_code == 200 else []
        champs[t] = next((x["approach"] for x in lb if x.get("rank") == 1), lb[0]["approach"] if lb else None)
    out["champions"] = champs
    r = get("/api/policy")
    out["policy_pick"] = _get(r.json(), "live.market.policy_pick") if r.status_code == 200 else None
    # the same Camry through the VIN estimate route: this is what loads the champion fits, so it is the evidence that the library
    # serves its numbers from registry-listed pickles (the loaded paths are recorded above) and which approach it calls champion
    est_spec = spec.get("estimate")
    out["estimate"] = None
    if est_spec:
        r = get(est_spec["route"].replace("{ASOF}", est_spec["as_of"]))
        body = r.json() if r.status_code == 200 else {}
        out["estimate"] = {"http": r.status_code, "ok": bool(body.get("ok")), "as_of": body.get("as_of"),
                           "champions": {t: ((((body.get("targets") or {}).get(t) or {}).get("champion") or {}).get("approach"))
                                         for t in spec["champions"]}}

    # the warehouse snapshot's assertions (the library's golden/snapshot_assertions.json) over its manifest tables
    out["snapshot_checks"] = None
    if warehouse:
        import duckdb
        from platform_models.registry import tree
        sdir = Path(cfg.SNAPSHOT_DIR) / warehouse
        man = json.loads((sdir / "manifest.json").read_text())
        con = duckdb.connect()
        for name, meta_t in man["tables"].items():
            con.execute(f"CREATE VIEW {name} AS SELECT * FROM read_parquet('{sdir / meta_t['file']}')")
        checks = json.loads((Path(cfg.GOLDEN_DIR) / "snapshot_assertions.json").read_text())["checks"]
        res = []
        for c in checks:
            v = con.execute(c["sql"]).fetchone()[0]
            res.append({"name": c["name"], "actual": float(v) if v is not None else None})
        out["snapshot_checks"] = res
        out["snapshot_file_integrity"] = {name: tree.sha256_file(sdir / m["file"]) == m["sha256"] for name, m in man["tables"].items()}
    est._load = orig_load
    after = _fit_files(data_root)
    written = sorted(set(after) - set(before)) + sorted(p for p in before if p in after and before[p] != after[p])
    out["fits"] = {"loaded": sorted(loaded), "written": [str(Path(p).relative_to(data_root)) for p in written],
                   "pickles_before": len(before), "pickles_after": len(after)}
    out["seconds"] = round(time.time() - t0, 1)
    progress(f"golden: measured the staged library in {out['seconds']} s ({len(loaded)} fits loaded, {len(written)} written)")
    return out


# ---------------------------------------------------------------------------------------------------------------- environment
def library_env(lab_backend: str, platform_src: str, package: str | None = None, scratch: str | None = None) -> dict:
    """The environment of the measuring subprocess: whitelisted (no database credential, no parent secret), staged library only,
    no live vin-central, the VIN Oracle port closed, no bytecode. Mirrors tools/ci/models.sh pyenv()."""
    home = os.path.expanduser("~")
    scratch = scratch or os.path.join(home, "platform", "scratch", "p13")
    nvc = os.path.join(scratch, "no-vin-central")
    os.makedirs(nvc, exist_ok=True)
    venv = os.environ.get("VIRTUAL_ENV") or sys.prefix
    return {
        "PATH": f"{venv}/bin:/usr/local/bin:/usr/bin:/bin", "HOME": home, "LANG": "C", "LC_ALL": "C",
        "TMPDIR": os.environ.get("TMPDIR", "/tmp"), "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONPATH": f"{lab_backend}:{platform_src}", "DEMAND_LAB_HOME": lab_backend, "VIRTUAL_ENV": venv,
        "VIN_CENTRAL_HOME": nvc, "VINCENTRAL_ENV": os.path.join(nvc, "absent.env"), "VIN_ORACLE_URL": "http://127.0.0.1:9",
        "VINPRICE_WARM": "0", "PRICE_ENGINE_PACKAGE": package or os.path.join(home, "price-engine-package"),
        "VIN_STAGE": "1", "VIN_PLATFORM_ROLE": "batch",
    }


# ---------------------------------------------------------------------------------------------------------------- CLI
def run(*, derived: str, central: str, warehouse: str | None, spec_path: Path = DEFAULT_SPEC, golden_dir: Path | None = None,
        package: Path | None = None, actuals_in: Path | None = None, actuals_out: Path | None = None, progress=print) -> dict:
    spec = json.loads(Path(spec_path).read_text())
    if actuals_in:
        actuals = json.loads(Path(actuals_in).read_text())
        gd = golden_dir
        if gd is None:
            gd = Path(actuals.get("golden_dir") or "")
    else:
        actuals = collect(warehouse=warehouse, package=package or Path(os.environ.get("PRICE_ENGINE_PACKAGE") or Path.home() / "price-engine-package"),
                          spec=spec, progress=progress)
        import demandlab.config as cfg
        actuals["golden_dir"] = str(cfg.GOLDEN_DIR)
        gd = golden_dir or Path(cfg.GOLDEN_DIR)
    if actuals_out:
        Path(actuals_out).write_text(json.dumps(actuals, indent=1, default=str))
    expect = {"derived": derived, "central": central, "warehouse": warehouse}
    res = evaluate(spec, actuals, Path(gd), expect)
    res["spec"] = str(spec_path)
    res["golden_dir"] = str(gd)
    res["library"] = actuals.get("library")
    res["fits"] = actuals.get("fits")
    res["measured_at"] = actuals.get("measured_at")
    res["seconds"] = actuals.get("seconds")
    lib = actuals.get("library") or {}
    res["refused_set"] = (lib.get("derived"), lib.get("central")) != (derived, central)
    return res


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--derived", required=True)
    ap.add_argument("--central", required=True)
    ap.add_argument("--warehouse")
    ap.add_argument("--spec", type=Path, default=DEFAULT_SPEC)
    ap.add_argument("--golden-dir", type=Path)
    ap.add_argument("--package", type=Path)
    ap.add_argument("--actuals-in", type=Path)
    ap.add_argument("--actuals-out", type=Path)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args(argv)
    res = run(derived=a.derived, central=a.central, warehouse=a.warehouse, spec_path=a.spec, golden_dir=a.golden_dir, package=a.package,
              actuals_in=a.actuals_in, actuals_out=a.actuals_out)
    if a.out:
        a.out.write_text(json.dumps(res, indent=1, default=str))
    for c in res["checks"]:
        if not c["ok"] or c["kind"] == "hard" and not c["name"].startswith("snapshot."):
            print(f"  {'ok  ' if c['ok'] else ('drift' if c['kind'] != 'hard' else 'FAIL')} {c['name']:44s} actual {c['actual']!r:>14} expected {c['expected']!r}")
    sa = res["snapshot_assertions"]
    print(f"golden: {res['n_checks']} checks; snapshot assertions {sa['total']} (hard failed {sa['hard_failed']}, drift {sa['drift']}); "
          f"hard failed: {res['hard_failed'] or 'none'}")
    if res["refused_set"]:
        print(f"golden: REFUSED: the staged library serves derived {res['library'].get('derived')} / central {res['library'].get('central')}, "
              f"not {a.derived} / {a.central}; the numbers are not about that set")
        return EXIT_REFUSED_SET
    print("golden: " + ("GATE PASSED" if res["ok"] else "GATE FAILED"))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
