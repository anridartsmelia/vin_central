#!/usr/bin/env python3
"""Legacy test runner: runs every existing script-style test file as a subprocess and judges it from what it prints.

The demand-lab (and VIN Oracle) tests are plain-assert scripts with their own `if __name__ == "__main__":` printer. They are
not pytest tests and are not edited. This runner starts each file exactly the way its docstring says (a fresh interpreter, the
file as __main__), reads its output, and says for every file:

    expected   test functions defined at module level (counted from the source with ast, never imported)
    ok / fail  what the printer reported
    verdict    ok only when the exit code is 0, no test printed FAIL, the printer's own summary says no failure, AND every
               expected test printed ok (a file that dies half way, or silently skips tests, is "incomplete", not green)

Four printer styles exist and all are parsed:
    "ok    name" ... "N/M passed"          "ok name" with "N failure(s)" / "N failures" / "N failed"        and no summary at all
    (test_dealers_export.py and test_spec_economics.py print only "ok name" and fail by raising: the exit code decides).

A reference log (the logs of the 2026-10-19 demo test runs) may be named per file; every test that the log says passed must pass
now (a regression otherwise); tests added after the log was written are listed as "new since reference".

ISOLATION (the tests must neither reach live data nor live services):
    * the child's environment is a whitelist; no DSN, password, token or key of the parent is passed on;
    * VIN_CENTRAL_HOME / VINCENTRAL_ENV point at an empty scratch directory, so dealers.lots.dsn() and dealers.export find no
      vin-central .env and never open a Postgres connection;
    * VIN_ORACLE_URL points at a closed port, so no test can call the live Oracle;
    * PYTHONDONTWRITEBYTECODE=1 and PYTHONPATH names only the STAGED lab copy;
    * the startup assert of platform_models runs in the child before the test file (disable with --no-assert for diagnosis);
    * VIN_STAGE=1 and VIN_PLATFORM_ROLE=batch mark the child as a stage batch job for the memory guard and the host watchdog.
It never touches a live tree: lab and oracle must be under ~/platform/releases (checked).

    run_legacy_tests.py --lab LAB_BACKEND --oracle ORACLE_BACKEND --models APPS_MODELS --out DIR
                        [--reference-logs DIR] [--only SUBSTRING ...] [--timeout SECONDS] [--no-assert] [--list]

Exit status: 0 all files green, 1 at least one file not green, 2 usage or isolation error.
"""
from __future__ import annotations

import argparse
import ast
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

# ----------------------------------------------------------------------------------------------- parsing
OK_RE = re.compile(r"^\s*ok\s+(\S+)\s*$")
FAIL_RE = re.compile(r"^\s*FAIL\s+(\S+?):?(?:\s|$)")
SUMMARY_RES = (
    (re.compile(r"^\s*(\d+)/(\d+) passed\s*$"), "passed_of"),     # "28/28 passed"
    (re.compile(r"^\s*(\d+) failure\(s\)\s*$"), "failures"),      # "0 failure(s)"
    (re.compile(r"^\s*(\d+) failures\s*$"), "failures"),          # "0 failures"
    (re.compile(r"^\s*(\d+) failed\s*$"), "failures"),            # "0 failed"
)


def parse_output(text: str) -> dict:
    """What a test printer said. Names keep their first occurrence order; a name printed twice counts once."""
    oks: list[str] = []
    fails: list[str] = []
    summary = None  # {"kind", "failed", "passed", "total"} of the LAST summary line
    for line in text.splitlines():
        m = OK_RE.match(line)
        if m:
            if m.group(1) not in oks:
                oks.append(m.group(1))
            continue
        m = FAIL_RE.match(line)
        if m:
            if m.group(1) not in fails:
                fails.append(m.group(1))
            continue
        for rx, kind in SUMMARY_RES:
            m = rx.match(line)
            if m:
                if kind == "passed_of":
                    p, t = int(m.group(1)), int(m.group(2))
                    summary = {"kind": kind, "passed": p, "total": t, "failed": t - p}
                else:
                    summary = {"kind": kind, "failed": int(m.group(1))}
                break
    return {"ok": oks, "fail": fails, "summary": summary}


def expected_tests(path: Path) -> list[str]:
    """Module-level functions named test_* (what every printer in these files iterates over), from the source."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    return [n.name for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name.startswith("test_")]


def judge(expected: list[str], parsed: dict, exit_code: int | None, timed_out: bool) -> tuple[str, list[str]]:
    """(verdict, reasons). Verdicts: ok | fail | incomplete | timeout."""
    why: list[str] = []
    if timed_out:
        return "timeout", ["the file did not finish within the timeout"]
    if exit_code != 0:
        why.append(f"exit code {exit_code}")
    if parsed["fail"]:
        why.append("failed: " + ", ".join(parsed["fail"]))
    s = parsed["summary"]
    if s and s["failed"] != 0:
        why.append(f"the printer's summary reports {s['failed']} failure(s)")
    if why:
        return "fail", why
    missing = [n for n in expected if n not in parsed["ok"]]
    if missing:
        return "incomplete", ["no ok line for: " + ", ".join(missing)]
    unknown = [n for n in parsed["ok"] if n not in expected]
    if unknown:  # a printer named something the source does not define at module level: say so, but it is not a failure
        return "ok", ["ok lines for names not defined at module level: " + ", ".join(unknown)]
    return "ok", []


def reference_names(log: Path) -> list[str]:
    return parse_output(log.read_text(errors="replace"))["ok"]


# ----------------------------------------------------------------------------------------------- environment
PASS_THROUGH = ("PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TZ", "TMPDIR", "HOSTNAME", "CUDA_VISIBLE_DEVICES")


def child_env(lab: Path, oracle: Path, models: Path, scratch: Path, venv: Path) -> dict:
    env = {k: os.environ[k] for k in PASS_THROUGH if k in os.environ}
    env["PATH"] = f"{venv}/bin:" + env.get("PATH", "/usr/bin:/bin")
    env["VIRTUAL_ENV"] = str(venv)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["PYTHONPATH"] = os.pathsep.join([str(lab), str(models)])
    env["DEMAND_LAB_HOME"] = str(lab)
    env["VIN_CENTRAL_HOME"] = str(scratch / "no-vin-central")           # an empty directory: no apps/backend/.env under it
    env["VINCENTRAL_ENV"] = str(scratch / "no-vin-central" / "absent.env")
    env["VIN_ORACLE_URL"] = "http://127.0.0.1:9"                          # discard port: a test that forgot its stub fails fast
    env["PRICE_ENGINE_PACKAGE"] = os.environ.get("PRICE_ENGINE_PACKAGE", str(Path.home() / "price-engine-package"))
    env["VIN_STAGE"] = "1"
    env["VIN_PLATFORM_ROLE"] = "batch"
    return env


def check_under_releases(p: Path, what: str) -> None:
    rel = (Path.home() / "platform" / "releases").resolve()
    real = p.resolve()
    if rel not in real.parents:
        raise SystemExit(f"run_legacy_tests: {what} {real} is not under {rel}; the runner only runs staged copies")


WRAPPER = (
    "import os, runpy, sys\n"
    "f = sys.argv[1]\n"
    "sys.path[0] = os.path.dirname(os.path.abspath(f))\n"      # exactly what `python f` does
    "if os.environ.get('P14_ASSERT', '1') == '1':\n"
    "    from platform_models import startup_assert\n"
    "    startup_assert.enforce()\n"
    "sys.argv = [f]\n"
    "runpy.run_path(f, run_name='__main__')\n"
)


def run_file(py: Path, test: Path, cwd: Path, env: dict, timeout: int, log: Path) -> tuple[int | None, bool, float, str]:
    t0 = time.time()
    try:
        p = subprocess.run([str(py), "-c", WRAPPER, str(test)], cwd=cwd, env=env, capture_output=True, text=True,
                           timeout=timeout, errors="replace")
        out, code, to = p.stdout + (("\n--- stderr ---\n" + p.stderr) if p.stderr else ""), p.returncode, False
        stdout = p.stdout
    except subprocess.TimeoutExpired as e:
        stdout = (e.stdout or b"").decode(errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
        out, code, to = stdout + "\n--- TIMEOUT ---\n", None, True
    log.write_text(out)
    return code, to, time.time() - t0, stdout


# ----------------------------------------------------------------------------------------------- main
# reference logs by test file (the 2026-10-19 demo runs); files without one are judged on their own printer only
REFERENCES = {
    "test_forward_policy.py": ["demo_test_forward_policy.log"],
    "test_monitor_outcomes.py": ["demo_test_monitor_outcomes.log"],
    "test_outcomes.py": ["demo_test_outcomes.log"],
    "test_vinprice_ai.py": ["demo_test_vinprice_ai.log"],
    "test_vinprice_auction.py": ["demo_test_vinprice_auction.log"],
    "test_vinprice_estimate.py": ["demo_test_vinprice_estimate.log"],
    "test_vinprice_new.py": ["demo_test_vinprice_new.log"],
    "test_vinprice_resale.py": ["demo_test_vinprice_resale.log"],
    "test_prices.py": ["demo_vo_test_prices.log"],
}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--lab", required=True, type=Path, help="staged lab backend directory (releases/<label>/lab/backend)")
    ap.add_argument("--oracle", required=True, type=Path, help="staged oracle backend directory (releases/<label>/oracle/backend)")
    ap.add_argument("--models", required=True, type=Path, help="apps/models directory of a platform release (holds platform_models/)")
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--venv", type=Path, default=Path.home() / "platform" / "venv-models")
    ap.add_argument("--reference-logs", type=Path, default=Path.home() / "logs")
    ap.add_argument("--only", action="append", default=[], help="run only files whose path contains this text (repeatable)")
    ap.add_argument("--timeout", type=int, default=3600)
    ap.add_argument("--no-assert", action="store_true")
    ap.add_argument("--list", action="store_true", help="list the files and expected test counts, run nothing")
    a = ap.parse_args(argv)

    for p, what in ((a.lab, "lab"), (a.oracle, "oracle")):
        if not p.is_dir():
            print(f"run_legacy_tests: {what} directory {p} not found", file=sys.stderr)
            return 2
        check_under_releases(p, what)
    py = a.venv / "bin" / "python"
    if not py.exists():
        print(f"run_legacy_tests: {py} not found (build the venv: tools/ci/models.sh build-env)", file=sys.stderr)
        return 2

    jobs = []  # (label, file, cwd)
    for d, cwd, tag in ((a.lab / "tests", a.lab, "lab"), (a.oracle / "tests", a.oracle, "oracle")):
        for f in sorted(d.glob("test_*.py")):
            jobs.append((f"{tag}/{f.name}", f, cwd))
    if a.only:
        jobs = [j for j in jobs if any(s in j[0] for s in a.only)]
    if a.list:
        tot = 0
        for label, f, _ in jobs:
            n = len(expected_tests(f))
            tot += n
            print(f"{label:46s} {n:3d}")
        print(f"{'total':46s} {tot:3d} test functions in {len(jobs)} files")
        return 0

    a.out.mkdir(parents=True, exist_ok=True)
    scratch = a.out / "scratch"
    (scratch / "no-vin-central").mkdir(parents=True, exist_ok=True)
    env = child_env(a.lab, a.oracle, a.models, scratch, a.venv)
    env["P14_ASSERT"] = "0" if a.no_assert else "1"

    rows = []
    for label, f, cwd in jobs:
        exp = expected_tests(f)
        log = a.out / (label.replace("/", "__") + ".log")
        print(f"[{time.strftime('%H:%M:%S')}] {label} ({len(exp)} tests) ...", flush=True)
        code, to, secs, stdout = run_file(py, f, cwd, env, a.timeout, log)
        parsed = parse_output(stdout)
        verdict, why = judge(exp, parsed, code, to)
        row = {"file": label, "expected": len(exp), "ok": len(parsed["ok"]), "fail": len(parsed["fail"]), "exit": code,
               "seconds": round(secs, 1), "verdict": verdict, "reasons": why, "log": str(log),
               "summary": parsed["summary"], "reference": None}
        refs = REFERENCES.get(f.name)
        if refs:
            names: list[str] = []
            for r in refs:
                rp = a.reference_logs / r
                if rp.exists():
                    names += reference_names(rp)
            if names:
                inter = [n for n in dict.fromkeys(names) if n in exp]
                regressed = [n for n in inter if n not in parsed["ok"]]
                new = [n for n in exp if n not in names]
                row["reference"] = {"logs": refs, "tests_in_log": len(set(names)), "matched": len(inter),
                                    "regressed": regressed, "new_since_reference": new}
                if regressed:
                    row["verdict"] = "fail"
                    row["reasons"] += ["regressed against the reference log: " + ", ".join(regressed)]
        rows.append(row)
        print(f"    {row['verdict']:10s} ok {row['ok']}/{row['expected']}  exit {code}  {row['seconds']}s"
              + ("" if not row["reasons"] else "  " + "; ".join(row["reasons"])[:300]), flush=True)

    total_exp = sum(r["expected"] for r in rows)
    total_ok = sum(r["ok"] for r in rows)
    bad = [r for r in rows if r["verdict"] != "ok"]
    report = {"finished_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "lab": str(a.lab), "oracle": str(a.oracle),
              "python": subprocess.run([str(py), "-V"], capture_output=True, text=True).stdout.strip(),
              "files": len(rows), "expected_tests": total_exp, "ok_tests": total_ok,
              "green_files": len(rows) - len(bad), "rows": rows}
    (a.out / "legacy-report.json").write_text(json.dumps(report, indent=1))

    print()
    print(f"{'file':44s} {'exp':>4s} {'ok':>4s} {'fail':>4s} {'secs':>7s}  verdict   reference")
    for r in rows:
        ref = r["reference"]
        refs = "-" if not ref else f"{ref['matched']}/{ref['tests_in_log']} of log matched, {len(ref['regressed'])} regressed, {len(ref['new_since_reference'])} new"
        print(f"{r['file']:44s} {r['expected']:4d} {r['ok']:4d} {r['fail']:4d} {r['seconds']:7.1f}  {r['verdict']:9s} {refs}")
    lab = [r for r in rows if r["file"].startswith("lab/")]
    ora = [r for r in rows if r["file"].startswith("oracle/")]
    print(f"\nlab: {sum(r['ok'] for r in lab)}/{sum(r['expected'] for r in lab)} test functions ok in {len(lab)} files; "
          f"oracle: {sum(r['ok'] for r in ora)}/{sum(r['expected'] for r in ora)} test functions ok in {len(ora)} files; "
          f"{len(bad)} file(s) not green")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
