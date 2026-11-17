"""Postgres side of the registry: connection, adoption writes, reads. psycopg 3, plain SQL, no DDL (the schema comes from the platform-db migrations).

Roles: adoption and promotion run as `vin_batch` (read-write on models.*, the identity sequences included); the Python API
runs as `vin_models` (SELECT only) and reads the pointer through `read_serving`. The DSN is never built here and never printed: it
comes from an environment variable (default DATABASE_URL_BATCH, the key of ~/platform/env/stage-batch.env) that the caller fills from
the mode-600 env file. `describe()` names host, port, database and role, nothing else.
"""
from __future__ import annotations

import datetime as dt
import os
from typing import Iterable

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .scan import FitPlan, SnapshotPlan

DEFAULT_DSN_ENV = "DATABASE_URL_BATCH"


class RegistryError(Exception):
    """A refusal with a message meant to be read by a person."""


class DriftError(RegistryError):
    """A registered directory or file no longer has the hash it was registered with."""


def connect(dsn_env: str = DEFAULT_DSN_ENV, *, dbname: str | None = None, require_port: int | None = None,
            autocommit: bool = False, application_name: str = "platform-registry") -> psycopg.Connection:
    dsn = os.environ.get(dsn_env)
    if not dsn:
        raise RegistryError(f"environment variable {dsn_env} is not set (fill it from the mode-600 env file; its value is never printed)")
    if dbname:
        dsn = make_conninfo(dsn, dbname=dbname)
    want = require_port if require_port is not None else (int(os.environ["REGISTRY_REQUIRE_PORT"]) if os.environ.get("REGISTRY_REQUIRE_PORT") else None)
    if want is not None:
        got = conninfo_to_dict(dsn).get("port")
        if str(got) != str(want):
            raise RegistryError(f"refusing to connect: the DSN in {dsn_env} points at port {got}, this run requires {want}")
    conn = psycopg.connect(dsn, autocommit=autocommit, row_factory=dict_row, application_name=application_name, connect_timeout=10)
    return conn


def describe(conn: psycopg.Connection) -> str:
    i = conn.info
    return f"{i.host}:{i.port}/{i.dbname} as {i.user}"


def _iso(d: dt.datetime | dt.date | None) -> str | None:
    return d.isoformat() if d else None


# ------------------------------------------------------------------------------------------------------------------ snapshots
def _same(old: dict, p: SnapshotPlan) -> bool:
    return old["sha256"] == p.sha256 and old["rel_path"] == p.rel_path


def register_snapshots(conn: psycopg.Connection, plans: Iterable[SnapshotPlan], *, update_drifted: bool = False,
                       dry_run: bool = False) -> tuple[dict[tuple[str, str], int], list[dict]]:
    """Insert every plan that is new, leave the identical ones, refuse (DriftError) the ones whose hash changed.

    Returns ({(kind, label): id}, [{kind, label, action, ...}]). action is inserted | unchanged | updated (update_drifted) |
    drift. With dry_run nothing is written and new rows get id -1. A drift without update_drifted raises DriftError after ALL
    plans were examined, so the message lists every drifted directory at once.
    """
    ids: dict[tuple[str, str], int] = {}
    actions: list[dict] = []
    drifted: list[str] = []
    with conn.cursor() as cur:
        for p in plans:
            cur.execute("SELECT id, rel_path, sha256, n_files, bytes, manifest FROM models.snapshot WHERE kind = %s AND label = %s", (p.kind, p.label))
            old = cur.fetchone()
            base = {"kind": p.kind, "label": p.label, "rel_path": p.rel_path, "sha256": p.sha256, "n_files": p.n_files, "bytes": p.bytes}
            if old is None:
                if dry_run:
                    ids[p.key] = -1
                else:
                    cur.execute(
                        "INSERT INTO models.snapshot (kind, label, rel_path, sha256, n_files, bytes, row_signature, manifest, data_date, status, created_at) "
                        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
                        (p.kind, p.label, p.rel_path, p.sha256, p.n_files, p.bytes, p.row_signature, Jsonb(p.manifest), p.data_date, p.status, p.created_at))
                    ids[p.key] = cur.fetchone()["id"]
                actions.append({**base, "action": "inserted", "status": p.status, "id": ids[p.key]})
                continue
            ids[p.key] = old["id"]
            if _same(old, p):
                actions.append({**base, "action": "unchanged", "id": old["id"]})
                continue
            detail = {"registered_sha256": old["sha256"], "registered_n_files": old["n_files"], "registered_bytes": old["bytes"], "registered_rel_path": old["rel_path"]}
            if update_drifted:
                if not dry_run:
                    man = dict(p.manifest)
                    hist = list((old["manifest"] or {}).get("history") or [])
                    hist.append({"at": dt.datetime.now(dt.timezone.utc).isoformat(), "sha256": old["sha256"], "n_files": old["n_files"],
                                 "bytes": old["bytes"], "rel_path": old["rel_path"]})
                    man["history"] = hist
                    cur.execute("UPDATE models.snapshot SET rel_path=%s, sha256=%s, n_files=%s, bytes=%s, row_signature=%s, manifest=%s, "
                                "data_date=%s, status=%s, created_at=%s WHERE id=%s",
                                (p.rel_path, p.sha256, p.n_files, p.bytes, p.row_signature, Jsonb(man), p.data_date, p.status, p.created_at, old["id"]))
                actions.append({**base, "action": "updated", "id": old["id"], **detail})
            else:
                drifted.append(f"{p.kind}/{p.label}")
                actions.append({**base, "action": "drift", "id": old["id"], **detail})
    if drifted:
        raise DriftError("registered directories changed since they were registered (immutable directories must not change): "
                         + ", ".join(drifted) + ". Nothing was written. Re-run with --update-drifted to re-register them (the old hash is kept in manifest.history).")
    return ids, actions


def ensure_set(conn: psycopg.Connection, *, warehouse_id: int | None, central_id: int, derived_id: int, reference_hash: str,
               note: str | None = None, dry_run: bool = False) -> tuple[int, bool]:
    """(snapshot_set id, created). The unique key (warehouse, central, derived, reference hash) makes adoption idempotent."""
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM models.snapshot_set WHERE warehouse_id IS NOT DISTINCT FROM %s AND central_id = %s AND derived_id = %s "
                    "AND reference_hash = %s", (warehouse_id, central_id, derived_id, reference_hash))
        r = cur.fetchone()
        if r:
            return r["id"], False
        if dry_run:
            return -1, True
        cur.execute("INSERT INTO models.snapshot_set (warehouse_id, central_id, derived_id, reference_hash, status, note) "
                    "VALUES (%s,%s,%s,%s,'candidate',%s) "
                    "ON CONFLICT (warehouse_id, central_id, derived_id, reference_hash) DO NOTHING RETURNING id",
                    (warehouse_id, central_id, derived_id, reference_hash, note))
        r = cur.fetchone()
        if r:
            return r["id"], True
        cur.execute("SELECT id FROM models.snapshot_set WHERE warehouse_id IS NOT DISTINCT FROM %s AND central_id = %s AND derived_id = %s "
                    "AND reference_hash = %s", (warehouse_id, central_id, derived_id, reference_hash))
        return cur.fetchone()["id"], False


# ------------------------------------------------------------------------------------------------------------------ fits
def register_fits(conn: psycopg.Connection, fits: Iterable[FitPlan], *, set_by_central: dict[str, int], update_drifted: bool = False,
                  dry_run: bool = False) -> dict:
    """Insert or refresh model_version rows. A fit file whose sha256 differs from its row is drift (a pickle must never change
    under a fit key). Returns counts and the list of drifted paths (empty unless update_drifted)."""
    counts = {"inserted": 0, "unchanged": 0, "updated": 0, "drift": 0, "champions": 0}
    drifted: list[str] = []
    with conn.cursor() as cur:
        for f in fits:
            sid = set_by_central.get(f.central_label)
            cur.execute("SELECT id, sha256, snapshot_set_id, is_champion, metrics, fit_version FROM models.model_version "
                        "WHERE target=%s AND approach=%s AND fit_key=%s", f.key)
            old = cur.fetchone()
            counts["champions"] += bool(f.is_champion)
            if old is None:
                counts["inserted"] += 1
                if not dry_run:
                    cur.execute("INSERT INTO models.model_version (target, approach, fit_key, rel_path, sha256, bytes, snapshot_set_id, fit_version, "
                                "library_versions, metrics, is_champion, created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                                (f.target, f.approach, f.fit_key, f.rel_path, f.sha256, f.bytes, sid if sid and sid > 0 else None, f.fit_version,
                                 Jsonb(f.library_versions), Jsonb(f.metrics), f.is_champion, f.created_at))
                continue
            if old["sha256"] != f.sha256:
                counts["drift"] += 1
                drifted.append(f.rel_path)
                if not update_drifted:
                    continue
                counts["updated"] += 1
                if not dry_run:
                    cur.execute("UPDATE models.model_version SET sha256=%s, bytes=%s, rel_path=%s, status='registered', created_at=%s WHERE id=%s",
                                (f.sha256, f.bytes, f.rel_path, f.created_at, old["id"]))
            # champion flag and evidence follow the leaderboard; the set id is kept once it is known
            if (old["is_champion"] != f.is_champion or old["metrics"] != f.metrics or (f.fit_version and old["fit_version"] != f.fit_version)
                    or (old["snapshot_set_id"] is None and sid and sid > 0)):
                counts["updated"] += 1
                if not dry_run:
                    cur.execute("UPDATE models.model_version SET is_champion=%s, metrics=%s, fit_version=COALESCE(%s, fit_version), "
                                "snapshot_set_id=COALESCE(snapshot_set_id, %s) WHERE id=%s",
                                (f.is_champion, Jsonb(f.metrics), f.fit_version, sid if sid and sid > 0 else None, old["id"]))
            else:
                counts["unchanged"] += 1
    if drifted and not update_drifted:
        raise DriftError("fit pickles changed under their fit key: " + ", ".join(drifted[:10]) + (" ..." if len(drifted) > 10 else "")
                         + ". Nothing was written. Re-run with --update-drifted to re-register them.")
    counts["drifted_paths"] = drifted
    return counts


# ------------------------------------------------------------------------------------------------------------------ reads
def get_pointer(cur) -> dict[str, dict]:
    cur.execute("SELECT name, snapshot_set_id, note, updated_at, updated_by FROM models.pointer")
    return {r["name"]: r for r in cur.fetchall()}


def get_set(cur, set_id: int) -> dict | None:
    """A snapshot_set with the four registry rows it names (warehouse, central, derived, reference as a snapshot row or None)."""
    cur.execute("SELECT * FROM models.snapshot_set WHERE id = %s", (set_id,))
    s = cur.fetchone()
    if s is None:
        return None
    for col in ("warehouse_id", "central_id", "derived_id"):
        s[col.replace("_id", "")] = None
        if s[col] is not None:
            cur.execute("SELECT * FROM models.snapshot WHERE id = %s", (s[col],))
            s[col.replace("_id", "")] = cur.fetchone()
    s["reference"] = None
    if s["reference_hash"] and len(s["reference_hash"]) == 64:
        cur.execute("SELECT * FROM models.snapshot WHERE kind = 'reference' AND sha256 = %s", (s["reference_hash"],))
        s["reference"] = cur.fetchone()
    if s["central"] is not None:
        cur.execute("SELECT * FROM models.snapshot WHERE kind = 'results' AND label = %s", (s["central"]["label"],))
        s["results"] = cur.fetchone()
    else:
        s["results"] = None
    return s


def read_serving(conn: psycopg.Connection) -> dict | None:
    """What a reader (the Python API, as vin_models) needs: the serving set, its directories and its previous set id, or None."""
    with conn.cursor() as cur:
        ptr = get_pointer(cur)
        if "serving" not in ptr:
            return None
        s = get_set(cur, ptr["serving"]["snapshot_set_id"])
        if s is None:
            return None
        return {"snapshot_set_id": s["id"], "previous_snapshot_set_id": (ptr.get("previous") or {}).get("snapshot_set_id"),
                "warehouse": s["warehouse"], "central": s["central"], "derived": s["derived"], "results": s["results"], "reference": s["reference"],
                "reference_hash": s["reference_hash"], "promoted_at": s["promoted_at"], "updated_at": ptr["serving"]["updated_at"]}
