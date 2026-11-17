"""adopt: scan the data root and register every directory, every fit and the serving candidate set.

    python -m platform_models.registry adopt [--root ~/platform/data] [--dry-run] [--update-drifted] [--json FILE]

Idempotent: running it twice registers nothing new and changes nothing. It writes ONLY to models.snapshot, models.snapshot_set and
models.model_version (as role vin_batch), in ONE transaction; it never writes to the data root and never moves the pointer
(promote does). A directory that is already registered with another hash is refused (nothing is written) unless --update-drifted.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

from . import db, scan


def adopt(root: str, *, dsn_env: str = db.DEFAULT_DSN_ENV, dbname: str | None = None, require_port: int | None = None,
          update_drifted: bool = False, dry_run: bool = False, lab_backend: str | None = None, workers: int = 4,
          progress=None, conn=None) -> dict:
    t0 = time.time()
    say = progress or (lambda *_: None)
    res = scan.scan_data_root(root, lab_backend=lab_backend, workers=workers, progress=say)
    out: dict = {
        "root": res.root, "dry_run": dry_run, "scan_seconds": round(time.time() - t0, 1),
        "snapshots_scanned": {k: sum(1 for s in res.snapshots if s.kind == k) for k in sorted({s.kind for s in res.snapshots})},
        "fits_scanned": len(res.fits), "unregistered_top_level": res.unregistered, "notes": res.notes,
        "serving_candidate": None,
    }
    if res.serving is None:
        raise db.RegistryError("no serving candidate in " + res.root + ": " + "; ".join(res.notes or ["derived, central or reference is missing"]))
    own = conn is None
    if own:
        conn = db.connect(dsn_env, dbname=dbname, require_port=require_port)
    try:
        out["database"] = db.describe(conn)
        ids, actions = db.register_snapshots(conn, res.snapshots, update_drifted=update_drifted, dry_run=dry_run)
        out["snapshot_actions"] = actions
        sv = res.serving
        wh_id = ids.get(("warehouse", sv.warehouse)) if sv.warehouse else None
        ce_id, de_id = ids[("central", sv.central)], ids[("derived", sv.derived)]
        sid, created = db.ensure_set(conn, warehouse_id=wh_id if wh_id and wh_id > 0 else None, central_id=ce_id, derived_id=de_id,
                                     reference_hash=sv.reference_hash, dry_run=dry_run,
                                     note=f"adopted from {res.root}: derived {sv.derived}, central {sv.central}, reference {sv.reference_hash[:16]}"
                                          + (f", warehouse {sv.warehouse}" if sv.warehouse else ""))
        out["serving_candidate"] = {"snapshot_set_id": sid, "created": created, "warehouse": sv.warehouse, "central": sv.central,
                                    "derived": sv.derived, "reference_hash": sv.reference_hash, "notes": sv.notes}
        out["fits"] = db.register_fits(conn, res.fits, set_by_central={sv.central: sid}, update_drifted=update_drifted, dry_run=dry_run)
        if dry_run:
            conn.rollback()
        else:
            conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        if own:
            conn.close()
    out["seconds"] = round(time.time() - t0, 1)
    return out


def format_summary(r: dict) -> str:
    L = [f"adopt {'(dry run) ' if r['dry_run'] else ''}{r['root']} -> {r.get('database', '?')}  ({r['seconds']} s, scan {r['scan_seconds']} s)"]
    L.append("  scanned: " + ", ".join(f"{n} {k}" for k, n in r["snapshots_scanned"].items()) + f", {r['fits_scanned']} fits")
    cnt: dict[str, int] = {}
    for a in r.get("snapshot_actions", []):
        cnt[a["action"]] = cnt.get(a["action"], 0) + 1
    L.append("  snapshots: " + (", ".join(f"{n} {k}" for k, n in sorted(cnt.items())) or "none"))
    for a in r.get("snapshot_actions", []):
        L.append(f"    {a['action']:9s} {a['kind']:10s} {a['label']:28s} {a['n_files']:4d} files {a['bytes']:>12,d} B  sha256 {a['sha256'][:16]}")
    s = r["serving_candidate"]
    L.append(f"  set: id {s['snapshot_set_id']} ({'created' if s['created'] else 'already registered'}): warehouse {s['warehouse']}, "
             f"derived {s['derived']}, central {s['central']}, reference {s['reference_hash'][:16]}")
    f = r["fits"]
    L.append(f"  fits: {f['inserted']} inserted, {f['unchanged']} unchanged, {f['updated']} updated, {f['drift']} drift, {f['champions']} champion(s)")
    if r["unregistered_top_level"]:
        L.append("  not registered (not model data or not the registry's): " + ", ".join(r["unregistered_top_level"]))
    for n in r["notes"] + s.get("notes", []):
        L.append(f"  note: {n}")
    return "\n".join(L)


def write_json(path: str, r: dict) -> None:
    Path(path).write_text(json.dumps(r, indent=1, default=str))
