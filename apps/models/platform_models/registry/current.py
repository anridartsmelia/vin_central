"""CURRENT.json: the file-system mirror of models.pointer.

Readers that cannot or should not open a database connection (a shell script, the stage tools, a library fallback) read
<data root>/CURRENT.json. The database is the authority: promote()/rollback() write the file AFTER the pointer transaction
committed, atomically (a temporary file in the same directory is written and fsynced BEFORE the commit, and renamed over
CURRENT.json after it, so a failed write rolls the pointer back and a crash between commit and rename leaves a stale file that
`status` reports and `write-current` repairs).

The file is not inside any registered directory, so writing it never changes a tree hash.
"""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path

NAME = "CURRENT.json"
SCHEMA = 1


def _row(s: dict | None) -> dict | None:
    if not s:
        return None
    return {"kind": s["kind"], "label": s["label"], "rel_path": s["rel_path"], "sha256": s["sha256"], "snapshot_id": s["id"],
            "data_date": s["data_date"].isoformat() if s.get("data_date") else None}


def build(serving: dict, *, actor: str, note: str | None = None, now: dt.datetime | None = None) -> dict:
    """The document for a serving dict as returned by db.read_serving."""
    now = now or dt.datetime.now(dt.timezone.utc)
    return {
        "schema": SCHEMA,
        "snapshot_set_id": serving["snapshot_set_id"],
        "previous_snapshot_set_id": serving.get("previous_snapshot_set_id"),
        "promoted_at": serving["promoted_at"].isoformat() if serving.get("promoted_at") else None,
        "pointer_updated_at": serving["updated_at"].isoformat() if serving.get("updated_at") else None,
        "warehouse": _row(serving.get("warehouse")),
        "derived": _row(serving.get("derived")),
        "central": _row(serving.get("central")),
        "results": _row(serving.get("results")),
        "reference": _row(serving.get("reference")),
        "reference_hash": serving.get("reference_hash"),
        "written_at": now.isoformat(),
        "written_by": actor,
        "note": note,
        "authority": "models.pointer in Postgres; this file is a mirror written after the pointer transaction",
    }


def stage_write(root: str | os.PathLike, doc: dict) -> Path:
    """Write the document to a temporary file next to CURRENT.json (fsynced); returns its path. Call commit() after the DB commit."""
    root = Path(root)
    tmp = root / f".{NAME}.{os.getpid()}.tmp"
    data = (json.dumps(doc, indent=1, sort_keys=True) + "\n").encode()
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
    try:
        os.write(fd, data)
        os.fsync(fd)
    finally:
        os.close(fd)
    return tmp


def commit(root: str | os.PathLike, tmp: Path) -> Path:
    dest = Path(root) / NAME
    os.replace(tmp, dest)
    try:
        dfd = os.open(root, os.O_RDONLY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    except OSError:
        pass
    return dest


def discard(tmp: Path) -> None:
    try:
        tmp.unlink()
    except OSError:
        pass


def read(root: str | os.PathLike) -> dict | None:
    try:
        return json.loads((Path(root) / NAME).read_text())
    except (OSError, ValueError):
        return None


def problems(root: str | os.PathLike, serving: dict | None) -> list[str]:
    """Why CURRENT.json does not match the pointer (empty list: it does)."""
    cur = read(root)
    if serving is None:
        return [] if cur is None else [f"{NAME} exists (set {cur.get('snapshot_set_id')}) but models.pointer has no 'serving' row"]
    if cur is None:
        return [f"{NAME} is missing (the pointer serves set {serving['snapshot_set_id']}); run write-current"]
    out = []
    want = build(serving, actor="check")
    for k in ("snapshot_set_id", "previous_snapshot_set_id", "reference_hash"):
        if cur.get(k) != want.get(k):
            out.append(f"{NAME} {k} = {cur.get(k)!r}, the pointer says {want.get(k)!r}")
    for k in ("warehouse", "derived", "central", "results", "reference"):
        a, b = cur.get(k) or {}, want.get(k) or {}
        if (a.get("label"), a.get("sha256")) != (b.get("label"), b.get("sha256")):
            out.append(f"{NAME} {k} = {a.get('label')!r}, the registry says {b.get('label')!r}")
    return out
