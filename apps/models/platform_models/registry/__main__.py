"""python -m platform_models.registry <command>   (HOST ONLY; see README.md)

    adopt           scan the data root and register directories, fits and the serving candidate set (idempotent)
    status          the pointer, the sets, counts, and whether CURRENT.json matches
    verify          recompute every registered tree hash and fit hash from the files
    promote [ID]    run the gates (integrity, freshness, rowcount, golden, fits, unchanged) and move the pointer
    rollback        swap serving and previous
    write-current   rewrite CURRENT.json from the pointer
    tree DIR        the registry tree hash of a directory under the rule of a kind (cross-check against sha256sum)

The database DSN comes from the environment variable named by --dsn-env (default DATABASE_URL_BATCH); it is never printed.
Exit codes: 0 done, 1 a gate or a verification failed, 2 refused (drift, no previous set, bad input), 3 the library does not serve the set.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from . import adopt as adopt_mod, current, db, golden, promote as promote_mod, scan, tree


def _root(a) -> str:
    return a.root or os.environ.get("VIN_DATA_ROOT") or str(Path.home() / "platform" / "data")


def _conn_args(a) -> dict:
    return {"dsn_env": a.dsn_env, "dbname": a.dbname, "require_port": a.require_port}


def _p(*x):
    print(*x, flush=True)


def cmd_adopt(a) -> int:
    r = adopt_mod.adopt(_root(a), update_drifted=a.update_drifted, dry_run=a.dry_run, lab_backend=a.lab_backend or os.environ.get("DEMAND_LAB_HOME"),
                        workers=a.workers, progress=_p if a.verbose else None, **_conn_args(a))
    _p(adopt_mod.format_summary(r))
    if a.json:
        adopt_mod.write_json(a.json, r)
    return 0


def cmd_scan(a) -> int:
    """Pure scan (no database): what adopt would register. --tsv prints kind, label, rel_path, sha256, files, bytes, status per directory."""
    res = scan.scan_data_root(_root(a), lab_backend=a.lab_backend or os.environ.get("DEMAND_LAB_HOME"), workers=a.workers)
    if a.tsv:
        for s in res.snapshots:
            _p("\t".join(map(str, (s.kind, s.label, s.rel_path, s.sha256, s.n_files, s.bytes, s.status))))
        return 0
    for s in res.snapshots:
        _p(f"{s.kind:10s} {s.label:28s} {s.n_files:4d} files {s.bytes:>12,d} B  {s.status:8s} sha256 {s.sha256[:16]}  data {s.data_date}")
    champs = [f for f in res.fits if f.is_champion]
    _p(f"fits: {len(res.fits)}; champions: " + ", ".join(f"{f.target}/{f.approach}" for f in champs))
    sv = res.serving
    if sv:
        _p(f"serving candidate: derived {sv.derived}, central {sv.central}, warehouse {sv.warehouse}, reference {sv.reference_hash[:16]}")
    if res.unregistered:
        _p("not registered: " + ", ".join(res.unregistered))
    for n in res.notes:
        _p("note: " + n)
    if a.json:
        Path(a.json).write_text(json.dumps({"root": res.root, "snapshots": [{**{k: getattr(s, k) for k in ("kind", "label", "rel_path", "sha256", "n_files", "bytes", "status")},
                                                                              "data_date": str(s.data_date)} for s in res.snapshots],
                                            "fits": len(res.fits), "serving": sv.__dict__ if sv else None}, indent=1))
    return 0


def cmd_status(a) -> int:
    r = promote_mod.status(_root(a), **_conn_args(a))
    _p(f"database: {r['database']}")
    _p("pointer: " + (", ".join(f"{k} = set {v['snapshot_set_id']} ({v['updated_by']}, {v['updated_at']})" for k, v in r["pointer"].items()) or "empty"))
    for s in r["sets"]:
        _p(f"  set {s['id']}: {s['status']:9s} warehouse {s['warehouse_id']} derived {s['derived_id']} central {s['central_id']} reference {s['reference']}"
           f"{' promoted ' + s['promoted_at'].isoformat() if s['promoted_at'] else ''}")
    _p(f"snapshots: {r['snapshots']}; fits: {r['fits']['n']} ({r['fits']['champions']} champion)")
    if r["serving"]:
        _p(f"serving: set {r['serving']['snapshot_set_id']}: derived {r['serving']['derived']}, central {r['serving']['central']}, "
           f"warehouse {r['serving']['warehouse']}, reference {r['serving']['reference']}")
    for p in r["current_json_problems"]:
        _p(f"CURRENT.json: {p}")
    if not r["current_json_problems"]:
        _p("CURRENT.json: matches the pointer" if r["serving"] else "CURRENT.json: absent, pointer empty")
    if a.json:
        Path(a.json).write_text(json.dumps(r, indent=1, default=str))
    return 1 if r["current_json_problems"] else 0


def cmd_verify(a) -> int:
    r = promote_mod.verify(_root(a), kinds=a.kind or None, fits=not a.no_fits, **_conn_args(a))
    _p(f"verify: {r['directories_checked']} directories and {r['fits_checked']} fits recomputed")
    for m in r["mismatches"] + r["current_json_problems"]:
        _p("  MISMATCH " + m)
    _p("verify: " + ("every hash matches the registry" if r["ok"] else "FAILED"))
    return 0 if r["ok"] else 1


def cmd_promote(a) -> int:
    lab = a.lab_backend or os.environ.get("DEMAND_LAB_HOME")
    if not lab:
        _p("promote: --lab-backend (or DEMAND_LAB_HOME) is required: the golden gate measures the staged library")
        return 2
    src = a.platform_src or str(Path(__file__).resolve().parents[2])
    runner = promote_mod.subprocess_golden_runner(lab_backend=lab, platform_src=src, package=a.package, spec=a.golden_spec, golden_dir=a.golden_dir,
                                                  timeout_s=a.timeout, actuals_out=a.keep_actuals)
    params = promote_mod.GateParams(max_derived_age_days=a.max_derived_age_days, max_central_age_days=a.max_central_age_days,
                                    max_shrink=a.max_shrink, allow_older=a.allow_older)
    try:
        r = promote_mod.promote(_root(a), a.set_id, actor=a.actor, note=a.note, params=params, golden_runner=runner, dry_run=a.dry_run,
                                progress=_p, mirror=not a.no_mirror, **_conn_args(a))
    except promote_mod.GateFailed as e:
        _p(f"promote: REFUSED: {e}")
        if a.json:
            Path(a.json).write_text(json.dumps({"refused": True, "gate": e.gate, "reasons": e.reasons, "report": e.report}, indent=1, default=str))
        return 3 if e.gate == "golden" and "serves derived" in " ".join(e.reasons) else 1
    _p(f"promote: set {r['set_id']}: {r['action']} ({r['seconds']} s); gates: " + ", ".join(f"{k} {'ok' if v['ok'] else 'FAILED'}" for k, v in r["gates"].items()))
    if r.get("current_json"):
        _p(f"promote: {r['current_json']} written")
    if a.json:
        Path(a.json).write_text(json.dumps(r, indent=1, default=str))
    return 0


def cmd_rollback(a) -> int:
    r = promote_mod.rollback(_root(a), actor=a.actor, note=a.note, mirror=not a.no_mirror, allow_not_newest=a.allow_not_newest, **_conn_args(a))
    _p(f"rollback: serving is now set {r['serving']}, previous is set {r['previous']}; "
       + (f"{r['current_json']} written" if r["current_json"] else "CURRENT.json not written (--no-mirror)"))
    return 0


def cmd_write_current(a) -> int:
    r = promote_mod.write_current(_root(a), actor=a.actor, **_conn_args(a))
    _p(f"write-current: set {r['snapshot_set_id']} -> {r['current_json']}")
    return 0


def cmd_tree(a) -> int:
    rule = scan.RULES[a.kind]
    sha, entries = tree.hash_tree(a.dir, rule, a.workers)
    if a.list:
        for e in entries:
            _p(f"{e.sha256 or 'size:' + str(e.bytes)}  {e.rel}")
    _p(f"{sha}  {len(entries)} files  {sum(e.bytes for e in entries)} bytes  kind {a.kind}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="python -m platform_models.registry", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    # the common options are accepted before or after the command (SUPPRESS: a sub-parser never overwrites a value given before it)
    common = argparse.ArgumentParser(add_help=False)
    for p, d in ((ap, None), (common, argparse.SUPPRESS)):
        p.add_argument("--root", default=d, help="data root (default $VIN_DATA_ROOT or ~/platform/data)")
        p.add_argument("--dsn-env", default=db.DEFAULT_DSN_ENV if d is None else d, help="name of the environment variable holding the DSN")
        p.add_argument("--dbname", default=d, help="connect to this database of the same server instead of the one in the DSN (scratch tests)")
        p.add_argument("--require-port", type=int, default=d, help="refuse unless the DSN points at this port (the stage cluster is 5434)")
        p.add_argument("--json", default=d, help="also write the result as JSON to this file")
    sub = ap.add_subparsers(dest="cmd", required=True)
    _add_parser = sub.add_parser
    sub.add_parser = lambda name, **kw: _add_parser(name, parents=[common], **kw)
    s = sub.add_parser("adopt")
    s.add_argument("--dry-run", action="store_true")
    s.add_argument("--update-drifted", action="store_true", help="re-register directories whose hash changed (old hash kept in manifest.history)")
    s.add_argument("--lab-backend", help="staged lab backend directory; only used to read FIT_VERSION as text")
    s.add_argument("--workers", type=int, default=4)
    s.add_argument("-v", "--verbose", action="store_true")
    s.set_defaults(fn=cmd_adopt)
    s = sub.add_parser("scan", help="pure scan of the data root (no database)")
    s.add_argument("--tsv", action="store_true")
    s.add_argument("--lab-backend")
    s.add_argument("--workers", type=int, default=4)
    s.set_defaults(fn=cmd_scan)
    sub.add_parser("status").set_defaults(fn=cmd_status)
    s = sub.add_parser("verify")
    s.add_argument("--kind", action="append", help="limit to a kind (repeatable)")
    s.add_argument("--no-fits", action="store_true")
    s.set_defaults(fn=cmd_verify)
    s = sub.add_parser("promote")
    s.add_argument("set_id", nargs="?", type=int)
    s.add_argument("--actor")
    s.add_argument("--note")
    s.add_argument("--dry-run", action="store_true", help="run the gates, move nothing")
    s.add_argument("--lab-backend", help="staged lab backend (default $DEMAND_LAB_HOME)")
    s.add_argument("--platform-src", help="apps/models directory for PYTHONPATH of the measurement (default: this checkout)")
    s.add_argument("--package", help="price-engine package directory (default ~/price-engine-package)")
    s.add_argument("--golden-spec", help="alternative golden_spec.json (tests: an altered number must fail the gate)")
    s.add_argument("--golden-dir", help="alternative golden/ directory with price_assertions.json and snapshot_assertions.json")
    s.add_argument("--keep-actuals", help="write the raw golden measurement here (tests re-judge it against altered numbers with golden --actuals-in)")
    s.add_argument("--timeout", type=int, default=3600)
    s.add_argument("--max-derived-age-days", type=int, default=21)
    s.add_argument("--max-central-age-days", type=int, default=7)
    s.add_argument("--max-shrink", type=float, default=0.20)
    s.add_argument("--allow-older", action="store_true")
    s.add_argument("--no-mirror", action="store_true", help="do not write CURRENT.json (tests against a scratch database that must not touch the data root)")
    s.set_defaults(fn=cmd_promote)
    s = sub.add_parser("rollback")
    s.add_argument("--actor")
    s.add_argument("--note")
    s.add_argument("--no-mirror", action="store_true", help="do not write CURRENT.json")
    s.add_argument("--allow-not-newest", action="store_true",
                   help="roll back even when the previous set is not the newest snapshots by name (the estimate workers then report pointer_mismatch until the library follows the pointer itself)")
    s.set_defaults(fn=cmd_rollback)
    s = sub.add_parser("write-current")
    s.add_argument("--actor")
    s.set_defaults(fn=cmd_write_current)
    s = sub.add_parser("tree")
    s.add_argument("dir")
    s.add_argument("--kind", required=True, choices=sorted(scan.RULES))
    s.add_argument("--list", action="store_true")
    s.add_argument("--workers", type=int, default=4)
    s.set_defaults(fn=cmd_tree)
    return ap


def main(argv: list[str] | None = None) -> int:
    a = build_parser().parse_args(argv)
    try:
        return a.fn(a)
    except db.DriftError as e:
        _p(f"refused: {e}")
        return 2
    except promote_mod.GateFailed as e:
        _p(f"refused: {e}")
        return 1
    except (db.RegistryError, scan.ScanError, tree.TreeError) as e:
        _p(f"refused: {e}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
