"""promote() and rollback(): moving the serving pointer.

promote(set) runs the gates, in this order, and only if ALL pass flips models.pointer in ONE transaction:

  integrity   every registered directory of the set (warehouse, derived, central, results, reference) and every fit of the set
              still has the sha256 it was registered with (recomputed from the files)
  freshness   derived and central are not older than the limits, and the set is not older than the one being served (no silent
              downgrade; --allow-older says so on purpose)
  rowcount    no table of the central snapshot or of the derived panels lost more than max_shrink of its rows against the serving
              set, and none disappeared (the first promotion has nothing to compare with and records the counts)
  golden      the golden assertions (golden.py): the engine Camry s3 = $6,437 and its ten sibling numbers, the Lab price Camry
              [XV50] 2015 / 120,000 km = $6,762, the three champions, the market policy pick, and the 16 snapshot assertions of
              the warehouse snapshot, measured in-process on the STAGED library; the library must be serving the very set that is
              being promoted (else the gate refuses: fail closed), and every fit it loads must be a registry-listed file
  unchanged   after the measurement the registered directories still have their hashes (the library wrote nothing into the set)

The pointer move: serving becomes the candidate; the set that served becomes `previous` (and 'retired'); the candidate becomes
'serving' with promoted_at and the gate results in snapshot_set.assertions; the trigger on models.pointer sends NOTIFY
serving_changed at commit. CURRENT.json (the file mirror) is written right after the commit (current.py). rollback() swaps serving
and previous in one transaction and needs no gate: the previous set was the serving set and its hashes are checked cheaply.

Who may move the pointer (models/0005_pointer_gate.sql): vin_batch has NO write privilege on models.pointer and
cannot change the status of a snapshot_set. The writes go through the SECURITY DEFINER functions models.promote_set (which takes the
gate report, refuses a report that lacks a gate or records one as failed, and a pointer that moved) and models.rollback_pointer.
The report is evidence the caller supplies: the database cannot re-run the gates, so they protect against mistakes and casual
direct writes, not against a holder of the vin_batch password who forges a report. Gate inputs that are not the defaults (an
--allow-older, other limits, another golden spec or golden directory) are listed under report["overrides"]; the function then
requires a note of at least 20 characters.

Run as role vin_batch; the connection must be autocommit (the transaction is explicit).
"""
from __future__ import annotations

import datetime as dt
import getpass
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, asdict
from pathlib import Path

import psycopg

from . import current, db, golden, scan, tree

LOCK_KEY = 4119730013   # pg_advisory_xact_lock key of every pointer move (constant, arbitrary)


@dataclass
class GateParams:
    max_derived_age_days: int = 21
    max_central_age_days: int = 7
    max_shrink: float = 0.20
    allow_older: bool = False
    min_free_mb: int = 14000          # the memguard stops stage processes under 12 GB; the measurement adds the library's ~8 GB
    today: dt.date | None = None


class GateFailed(db.RegistryError):
    def __init__(self, gate: str, reasons: list[str], report: dict):
        super().__init__(f"gate '{gate}' failed: " + "; ".join(reasons))
        self.gate, self.reasons, self.report = gate, reasons, report


def default_actor() -> str:
    try:
        return f"{getpass.getuser()}@{socket.gethostname()}"
    except Exception:  # noqa: BLE001
        return "registry"


def _free_mb() -> int | None:
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemAvailable:"):
                return int(line.split()[1]) // 1024
    except OSError:
        pass
    return None


# ------------------------------------------------------------------------------------------------------------------ gates
def _rows_of(s: dict) -> list[tuple[str, dict]]:
    return [(k, s[k]) for k in ("warehouse", "derived", "central", "results", "reference") if s.get(k)]


def _recompute(root: Path, row: dict) -> str:
    sha, _ = tree.hash_tree(root / row["rel_path"], scan.RULES[row["kind"]])
    return sha


def check_integrity(conn, root: Path, s: dict, *, with_fits: bool = True) -> dict:
    bad: list[str] = []
    checked = []
    for k, row in _rows_of(s):
        if row["status"] != "complete":
            bad.append(f"{row['kind']} {row['label']} has status {row['status']}")
            continue
        try:
            sha = _recompute(root, row)
        except (tree.TreeError, OSError) as e:
            bad.append(f"{row['kind']} {row['label']}: {e}")
            continue
        checked.append({"kind": row["kind"], "label": row["label"], "ok": sha == row["sha256"]})
        if sha != row["sha256"]:
            bad.append(f"{row['kind']} {row['label']} no longer has its registered sha256 (registered {row['sha256'][:16]}, now {sha[:16]})")
    if s.get("derived") is None or s.get("central") is None:
        bad.append("the set has no derived or no central snapshot")
    nfits = 0
    if with_fits:
        with conn.cursor() as cur:
            cur.execute("SELECT rel_path, sha256 FROM models.model_version WHERE snapshot_set_id = %s ORDER BY rel_path", (s["id"],))
            fits = cur.fetchall()
        for f in fits:
            nfits += 1
            try:
                if tree.sha256_file(root / f["rel_path"]) != f["sha256"]:
                    bad.append(f"fit {f['rel_path']} no longer has its registered sha256")
            except OSError as e:
                bad.append(f"fit {f['rel_path']}: {e}")
    return {"ok": not bad, "reasons": bad, "directories": checked, "fits_checked": nfits}


def check_freshness(s: dict, serving: dict | None, p: GateParams) -> dict:
    today = p.today or dt.datetime.now(dt.timezone.utc).date()
    why: list[str] = []
    info: dict = {"today": today.isoformat()}
    for k, lim in (("derived", p.max_derived_age_days), ("central", p.max_central_age_days)):
        row = s.get(k)
        d = row.get("data_date") if row else None
        if d is None:
            why.append(f"{k} has no data date")
            continue
        age = (today - d).days
        info[f"{k}_data_date"], info[f"{k}_age_days"] = d.isoformat(), age
        if age > lim:
            why.append(f"{k} data is {age} days old (limit {lim})")
    if serving is not None and serving["id"] != s["id"] and not p.allow_older:
        for k in ("derived", "central"):
            a, b = (s.get(k) or {}).get("label"), (serving.get(k) or {}).get("label")
            info[f"{k}_vs_serving"] = f"{a} vs {b}"
            if a and b and a < b:
                why.append(f"{k} {a} is older than the serving set's {b} (a downgrade; --allow-older to do it on purpose)")
    return {"ok": not why, "reasons": why, **info}


def check_rowcount(s: dict, serving: dict | None, p: GateParams) -> dict:
    def tables(set_: dict) -> dict[str, int]:
        out: dict[str, int] = {}
        for k in ("central", "derived"):
            for name, n in ((set_.get(k) or {}).get("manifest") or {}).get("tables", {}).items():
                if isinstance(n, int):
                    out[f"{k}/{name}"] = n
        return out
    cand = tables(s)
    if serving is None or serving["id"] == s["id"]:
        zero = sorted(t for t, n in cand.items() if n == 0)
        return {"ok": True, "reasons": [], "compared_with": None, "tables": len(cand), "rows": sum(cand.values()), "zero_row_tables": zero,
                "note": "first promotion or the set already serving: nothing to compare with, counts recorded"}
    prev = tables(serving)
    why = []
    for t, n_old in sorted(prev.items()):
        if t not in cand:
            if n_old > 0:
                why.append(f"{t} disappeared (had {n_old} rows)")
            continue
        if n_old > 0 and cand[t] < n_old * (1 - p.max_shrink):
            why.append(f"{t} shrank from {n_old} to {cand[t]} rows (more than {int(p.max_shrink * 100)}%)")
    return {"ok": not why, "reasons": why, "compared_with": serving["id"], "tables_compared": len(set(prev) & set(cand)), "rows": sum(cand.values())}


def subprocess_golden_runner(*, lab_backend: str, platform_src: str, package: str | None = None, spec: str | None = None,
                             golden_dir: str | None = None, timeout_s: int = 3600, scratch: str | None = None,
                             actuals_out: str | None = None):
    """The default golden runner: the measurement in a child process on the staged library (see golden.library_env)."""
    def run(s: dict) -> dict:
        free = _free_mb()
        if free is not None and free < GateParams.min_free_mb:
            raise db.RegistryError(f"not enough free memory for the golden measurement: {free} MB available, {GateParams.min_free_mb} MB needed")
        d = tempfile.mkdtemp(prefix="p13-golden-", dir=scratch or None)
        out = os.path.join(d, "golden.json")
        cmd = [sys.executable, "-m", "platform_models.registry.golden", "--derived", s["derived"]["label"], "--central", s["central"]["label"], "--out", out]
        if s.get("warehouse"):
            cmd += ["--warehouse", s["warehouse"]["label"]]
        if spec:
            cmd += ["--spec", spec]
        if golden_dir:
            cmd += ["--golden-dir", golden_dir]
        if package:
            cmd += ["--package", package]
        if actuals_out:
            cmd += ["--actuals-out", actuals_out]
        pre =["nice", "-n", "10"]
        if shutil.which("taskset") and (os.cpu_count() or 0) >= 40:
            pre += ["taskset", "-c", "8-39"]
        t0 = time.time()
        proc = subprocess.run(pre + cmd, env=golden.library_env(lab_backend, platform_src, package, scratch), capture_output=True, text=True, timeout=timeout_s)
        res = None
        if os.path.exists(out):
            try:
                res = json.loads(Path(out).read_text())
            except ValueError:
                res = None
        tail = "\n".join((proc.stdout + proc.stderr).strip().splitlines()[-25:])
        if res is None:
            return {"ok": False, "exit_code": proc.returncode, "reasons": ["the golden measurement produced no result"], "output_tail": tail,
                    "seconds": round(time.time() - t0, 1)}
        res["exit_code"] = proc.returncode
        res["output_tail"] = tail
        # gate inputs that are not the committed defaults: recorded in the report, and the database then asks for a note
        res["inputs_overridden"] = [n for n, v in (("golden_spec", spec), ("golden_dir", golden_dir), ("price_engine_package", package)) if v]
        try:
            res["spec_sha256"] = tree.sha256_file(Path(spec) if spec else golden.DEFAULT_SPEC)
        except OSError:
            res["spec_sha256"] = None
        shutil.rmtree(d, ignore_errors=True)
        return res
    return run


def check_golden(s: dict, runner) -> dict:
    res = runner(s)
    why: list[str] = []
    if res.get("refused_set"):
        lib = res.get("library") or {}
        why.append(f"the staged library serves derived {lib.get('derived')} / central {lib.get('central')}, not this set: the golden numbers would not be about it")
    if res.get("hard_failed"):
        why.append("failed: " + ", ".join(res["hard_failed"][:8]) + (" ..." if len(res["hard_failed"]) > 8 else ""))
    if not res.get("ok") and not why:
        why.extend(res.get("reasons") or [f"golden measurement exit code {res.get('exit_code')}"])
    ok = bool(res.get("ok")) and not res.get("refused_set") and not why
    # keep the stored report compact: the checks that matter, not the whole table
    slim = {k: res.get(k) for k in ("ok", "n_checks", "hard_failed", "drift", "snapshot_assertions", "library", "measured_at", "seconds", "spec",
                                    "golden_dir", "refused_set", "exit_code", "inputs_overridden", "spec_sha256")}
    slim["checks"] = [{k: c.get(k) for k in ("name", "kind", "ok", "actual", "expected", "tolerance")} for c in (res.get("checks") or [])]
    fits = res.get("fits") or {}
    slim["fits_loaded"] = fits.get("loaded") or []
    slim["fits_written"] = fits.get("written") or []
    return {"ok": ok, "reasons": why, "result": slim, "output_tail": res.get("output_tail")}


def check_loaded_fits(conn, s: dict, golden_report: dict) -> dict:
    """Every fit the library loaded while measuring must be a registry-listed file; the champion fits it loaded are reported."""
    loaded = golden_report.get("result", {}).get("fits_loaded") or []
    with conn.cursor() as cur:
        cur.execute("SELECT rel_path, target, approach, is_champion FROM models.model_version WHERE snapshot_set_id = %s", (s["id"],))
        reg = {r["rel_path"]: r for r in cur.fetchall()}
    unreg = [p for p in loaded if p not in reg]
    champ_loaded = sorted(f"{reg[p]['target']}/{reg[p]['approach']}" for p in loaded if p in reg and reg[p]["is_champion"])
    other_loaded = sorted(f"{reg[p]['target']}/{reg[p]['approach']}" for p in loaded if p in reg and not reg[p]["is_champion"])
    # the registry's champion flag is a static guess (the newest fit of the leaderboard's rank-1 approach); the library's own fit-key
    # hash decides which of the kept fits it loads. A champion approach for which the library loaded a DIFFERENT file than the one
    # flagged is a flag to fix (re-adopt after correcting, or the library keeps an older key), reported, and blocking.
    loaded_by_ta: dict[tuple[str, str], set[str]] = {}
    for p in loaded:
        if p in reg:
            loaded_by_ta.setdefault((reg[p]["target"], reg[p]["approach"]), set()).add(p)
    mismatch = []
    for p, r in reg.items():
        if r["is_champion"] and (r["target"], r["approach"]) in loaded_by_ta and p not in loaded_by_ta[(r["target"], r["approach"])]:
            mismatch.append(f"{r['target']}/{r['approach']}: registry flags {p.rsplit('/', 1)[-1]}, the library loaded "
                            + ", ".join(sorted(x.rsplit('/', 1)[-1] for x in loaded_by_ta[(r['target'], r['approach'])])))
    return {"ok": not unreg and not mismatch,
            "reasons": [f"the library loaded a fit that is not registry-listed: {p}" for p in unreg] + [f"champion flag differs from the fit the library loads: {m}" for m in mismatch],
            "loaded": len(loaded), "unregistered": unreg, "champion_fits_loaded": champ_loaded, "champion_mismatch": mismatch,
            "non_champion_fits_loaded": other_loaded, "loaded_paths": loaded}


# ------------------------------------------------------------------------------------------------------------------ pointer
def _require_autocommit(conn) -> None:
    if not conn.autocommit:
        raise db.RegistryError("promote and rollback need an autocommit connection (they open their own transaction)")


def _serving_set(conn, sid: int | None):
    if sid is None:
        return None
    with conn.cursor() as cur:
        return db.get_set(cur, sid)


def _refusal(e: psycopg.Error) -> db.RegistryError:
    """The refusal of models.promote_set / models.rollback_pointer as a message meant for a person (40001 = the pointer moved, P0001 = a gate or a rule)."""
    msg = (e.diag.message_primary if getattr(e, "diag", None) and e.diag.message_primary else str(e)).strip()
    return db.RegistryError(msg)


def overrides_of(p: "GateParams", golden_report: dict | None = None) -> list[str]:
    """The gate inputs of this run that are not the defaults (they are recorded in the report; the database then demands a note)."""
    d = GateParams()
    out = [name for name in ("max_derived_age_days", "max_central_age_days", "max_shrink", "allow_older") if getattr(p, name) != getattr(d, name)]
    out.extend((golden_report or {}).get("result", {}).get("inputs_overridden") or [])
    return out


def _write_current(conn, root: Path, actor: str, note: str | None):
    """Inside the pointer transaction: build CURRENT.json for the new pointer state and stage it (fsynced temp file)."""
    serving = db.read_serving(conn)
    return current.stage_write(root, current.build(serving, actor=actor, note=note))


def promote(root: str, set_id: int | None = None, *, actor: str | None = None, note: str | None = None,
            params: GateParams | None = None, golden_runner=None, dry_run: bool = False, dsn_env: str = db.DEFAULT_DSN_ENV,
            dbname: str | None = None, require_port: int | None = None, conn=None, progress=None, mirror: bool = True) -> dict:
    """Run the gates for `set_id` (default: the newest candidate) and move the pointer. Returns the report (also on refusal the
    GateFailed exception carries it). With dry_run the gates run and nothing is written."""
    say = progress or (lambda *_: None)
    p = params or GateParams()
    actor = actor or default_actor()
    rootp = Path(os.path.realpath(root))
    own = conn is None
    if own:
        conn = db.connect(dsn_env, dbname=dbname, require_port=require_port, autocommit=True, application_name="platform-registry-promote")
    _require_autocommit(conn)
    t0 = time.time()
    try:
        with conn.cursor() as cur:
            ptr = db.get_pointer(cur)
            if set_id is None:
                cur.execute("SELECT id FROM models.snapshot_set WHERE status = 'candidate' ORDER BY id DESC LIMIT 1")
                r = cur.fetchone()
                if not r:
                    raise db.RegistryError("no candidate snapshot_set to promote (run adopt)")
                set_id = r["id"]
            s = db.get_set(cur, set_id)
        if s is None:
            raise db.RegistryError(f"snapshot_set {set_id} does not exist")
        if s["status"] == "rejected":
            raise db.RegistryError(f"snapshot_set {set_id} was rejected; it cannot be promoted")
        serving_id = (ptr.get("serving") or {}).get("snapshot_set_id")
        serving = _serving_set(conn, serving_id)
        report: dict = {"set_id": set_id, "previous_serving": serving_id, "actor": actor, "at": dt.datetime.now(dt.timezone.utc).isoformat(),
                        "params": {k: (v.isoformat() if isinstance(v, dt.date) else v) for k, v in asdict(p).items()}, "gates": {}}

        def gate(name: str, fn):
            say(f"gate {name} ...")
            t = time.time()
            g = fn()
            g["seconds"] = round(time.time() - t, 1)
            report["gates"][name] = g
            say(f"gate {name}: {'ok' if g['ok'] else 'FAILED'} ({g['seconds']} s)")
            if not g["ok"]:
                raise GateFailed(name, g.get("reasons") or ["failed"], report)
            return g

        gate("integrity", lambda: check_integrity(conn, rootp, s))
        gate("freshness", lambda: check_freshness(s, serving, p))
        gate("rowcount", lambda: check_rowcount(s, serving, p))
        if golden_runner is None:
            raise db.RegistryError("no golden runner given: the gate cannot be skipped")
        g = gate("golden", lambda: check_golden(s, golden_runner))
        gate("fits_registered", lambda: check_loaded_fits(conn, s, g))
        gate("unchanged_by_measurement", lambda: {k: v for k, v in check_integrity(conn, rootp, s, with_fits=True).items()})
        report["overrides"] = overrides_of(p, g)
        report["seconds"] = round(time.time() - t0, 1)
        if dry_run:
            report["action"] = "dry-run"
            return report

        # ---- the pointer move: ONE transaction, then the file mirror
        tmp = None
        try:
            with conn.transaction():
                with conn.cursor() as cur:
                    # one definer function: lock, "the pointer did not move", status checks, the gate evidence, serving/previous, statuses
                    try:
                        cur.execute("SELECT models.promote_set(%s, %s, %s, %s, %s) AS action", (set_id, serving_id, db.Jsonb(report), note, actor))
                    except (psycopg.errors.SerializationFailure, psycopg.errors.RaiseException, psycopg.errors.InvalidParameterValue,
                            psycopg.errors.NoDataFound) as e:
                        raise _refusal(e) from e
                    report["action"] = cur.fetchone()["action"]
                    if report["action"] == "promoted":
                        cur.execute("UPDATE models.model_version SET status = 'verified' WHERE snapshot_set_id = %s AND rel_path = ANY(%s) "
                                    "AND status = 'registered'", (set_id, report["gates"]["fits_registered"].get("loaded_paths") or []))
                tmp = _write_current(conn, rootp, actor, note) if mirror else None
        except BaseException:
            if tmp:
                current.discard(tmp)
            raise
        report["current_json"] = str(current.commit(rootp, tmp)) if tmp else None
        return report
    finally:
        if own:
            conn.close()


def _newest_dir(d: Path, must: str) -> str | None:
    """The library's own rule (demandlab.vinprice.snap._newest): the last directory by name that holds `must`."""
    try:
        c = sorted(p.name for p in d.iterdir() if p.is_dir() and (p / must).exists())
    except OSError:
        return None
    return c[-1] if c else None


def not_newest_by_name(root: Path, s: dict | None) -> str | None:
    """None when the set's derived and central snapshots are the ones the estimate library would pick (newest by name under the data root); otherwise why not.
    A rollback to an older set used to leave the estimate workers in pointer_mismatch and the API answering 202 warming forever."""
    if not s:
        return None
    want_d = (s.get("derived") or {}).get("label")
    want_c = (s.get("central") or {}).get("label")
    for base in (root / "data", root):
        have_d = _newest_dir(base / "derived", "spells.parquet")
        have_c = _newest_dir(base / "vincentral", "manifest.json")
        if have_d is None and have_c is None:
            continue
        if (want_d and have_d and want_d != have_d) or (want_c and have_c and want_c != have_c):
            return f"the set names derived {want_d} and central {want_c}, but the newest snapshots by name are derived {have_d} and central {have_c}"
        return None
    return None


def rollback(root: str, *, actor: str | None = None, note: str | None = None, dsn_env: str = db.DEFAULT_DSN_ENV, dbname: str | None = None,
             require_port: int | None = None, conn=None, verify: bool = True, mirror: bool = True, allow_not_newest: bool = False) -> dict:
    """Swap 'serving' and 'previous' in one transaction. Raises RegistryError when there is no previous set, or (unless allow_not_newest) when the previous set is
    not the newest by name (the estimate workers could not serve it until the library follows the pointer itself)."""
    actor = actor or default_actor()
    rootp = Path(os.path.realpath(root))
    own = conn is None
    if own:
        conn = db.connect(dsn_env, dbname=dbname, require_port=require_port, autocommit=True, application_name="platform-registry-rollback")
    _require_autocommit(conn)
    try:
        with conn.cursor() as cur:
            ptr = db.get_pointer(cur)
        if "serving" not in ptr or "previous" not in ptr:
            raise db.RegistryError("nothing to roll back to: the pointer has no 'previous' set" if "serving" in ptr else "the pointer has no 'serving' set")
        cur_id, prev_id = ptr["serving"]["snapshot_set_id"], ptr["previous"]["snapshot_set_id"]
        if not allow_not_newest:
            with conn.cursor() as cur:
                s_prev = db.get_set(cur, prev_id)
            why = not_newest_by_name(rootp, s_prev)
            if why:
                raise db.RegistryError(
                    f"rollback refused: {why}. Until the library follows the pointer itself, the estimate workers price with the library's NEWEST snapshots by name, so serving an older set "
                    "would leave every per-car lookup 'warming' forever. Move the newer snapshot directories out of the data root first, or pass "
                    "allow_not_newest=True knowingly (the workers then report pointer_mismatch, which /api/ops/overview shows as critical).")
        if verify:
            with conn.cursor() as cur:
                s = db.get_set(cur, prev_id)
            chk = check_integrity(conn, rootp, s, with_fits=False)
            if not chk["ok"]:
                raise GateFailed("integrity", chk["reasons"], {"set_id": prev_id, "gates": {"integrity": chk}})
        tmp = None
        try:
            with conn.transaction():
                with conn.cursor() as cur:
                    try:
                        cur.execute("SELECT models.rollback_pointer(%s, %s, %s, %s)", (cur_id, prev_id, note, actor))
                    except (psycopg.errors.SerializationFailure, psycopg.errors.RaiseException) as e:
                        raise _refusal(e) from e
                tmp = _write_current(conn, rootp, actor, note or "rollback") if mirror else None
        except BaseException:
            if tmp:
                current.discard(tmp)
            raise
        path = current.commit(rootp, tmp) if tmp else None
        return {"action": "rolled-back", "serving": prev_id, "previous": cur_id, "current_json": str(path) if path else None, "actor": actor}
    finally:
        if own:
            conn.close()


def write_current(root: str, *, actor: str | None = None, dsn_env: str = db.DEFAULT_DSN_ENV, dbname: str | None = None,
                  require_port: int | None = None, conn=None) -> dict:
    """Rewrite CURRENT.json from the pointer (repairs a crash between the pointer commit and the file rename)."""
    own = conn is None
    if own:
        conn = db.connect(dsn_env, dbname=dbname, require_port=require_port, autocommit=True)
    try:
        serving = db.read_serving(conn)
        if serving is None:
            raise db.RegistryError("models.pointer has no 'serving' row; nothing to write")
        rootp = Path(os.path.realpath(root))
        tmp = current.stage_write(rootp, current.build(serving, actor=actor or default_actor(), note="write-current"))
        return {"snapshot_set_id": serving["snapshot_set_id"], "current_json": str(current.commit(rootp, tmp))}
    finally:
        if own:
            conn.close()


# ------------------------------------------------------------------------------------------------------------------ verify/status
def verify(root: str, *, dsn_env: str = db.DEFAULT_DSN_ENV, dbname: str | None = None, require_port: int | None = None, conn=None,
           kinds: list[str] | None = None, fits: bool = True) -> dict:
    """Recompute every registered tree hash and fit hash and compare with the registry; also check CURRENT.json against the pointer."""
    own = conn is None
    if own:
        conn = db.connect(dsn_env, dbname=dbname, require_port=require_port, autocommit=True)
    rootp = Path(os.path.realpath(root))
    try:
        bad: list[str] = []
        n = nf = 0
        with conn.cursor() as cur:
            cur.execute("SELECT kind, label, rel_path, sha256, status FROM models.snapshot WHERE status <> 'retired' ORDER BY kind, label")
            snaps = cur.fetchall()
            cur.execute("SELECT rel_path, sha256 FROM models.model_version WHERE status <> 'retired' ORDER BY rel_path")
            mv = cur.fetchall()
        for r in snaps:
            if kinds and r["kind"] not in kinds:
                continue
            n += 1
            try:
                sha = _recompute(rootp, r)
            except (tree.TreeError, OSError) as e:
                bad.append(f"{r['kind']}/{r['label']}: {e}")
                continue
            if sha != r["sha256"]:
                bad.append(f"{r['kind']}/{r['label']}: registered {r['sha256'][:16]}, files now {sha[:16]}")
        if fits:
            for f in mv:
                nf += 1
                try:
                    if tree.sha256_file(rootp / f["rel_path"]) != f["sha256"]:
                        bad.append(f"fit {f['rel_path']}: hash differs")
                except OSError as e:
                    bad.append(f"fit {f['rel_path']}: {e}")
        cur_bad = current.problems(rootp, db.read_serving(conn))
        return {"ok": not bad and not cur_bad, "directories_checked": n, "fits_checked": nf, "mismatches": bad, "current_json_problems": cur_bad}
    finally:
        if own:
            conn.close()


def status(root: str, *, dsn_env: str = db.DEFAULT_DSN_ENV, dbname: str | None = None, require_port: int | None = None, conn=None) -> dict:
    own = conn is None
    if own:
        conn = db.connect(dsn_env, dbname=dbname, require_port=require_port, autocommit=True)
    try:
        with conn.cursor() as cur:
            ptr = db.get_pointer(cur)
            cur.execute("SELECT id, status, warehouse_id, central_id, derived_id, left(reference_hash,16) AS reference, promoted_at FROM models.snapshot_set ORDER BY id")
            sets = cur.fetchall()
            cur.execute("SELECT kind, count(*) AS n FROM models.snapshot GROUP BY kind ORDER BY kind")
            snaps = {r["kind"]: r["n"] for r in cur.fetchall()}
            cur.execute("SELECT count(*) AS n, count(*) FILTER (WHERE is_champion) AS champions FROM models.model_version")
            mv = cur.fetchone()
        serving = db.read_serving(conn)
        return {"database": db.describe(conn), "pointer": {k: {"snapshot_set_id": v["snapshot_set_id"], "note": v["note"], "updated_by": v["updated_by"],
                                                              "updated_at": v["updated_at"].isoformat()} for k, v in ptr.items()},
                "sets": sets, "snapshots": snaps, "fits": mv,
                "serving": ({"snapshot_set_id": serving["snapshot_set_id"], "derived": serving["derived"]["label"], "central": serving["central"]["label"],
                             "warehouse": (serving["warehouse"] or {}).get("label"), "reference": (serving["reference_hash"] or "")[:16]} if serving else None),
                "current_json_problems": current.problems(Path(os.path.realpath(root)), serving)}
    finally:
        if own:
            conn.close()
