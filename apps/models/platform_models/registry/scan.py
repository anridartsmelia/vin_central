"""Scan a data root into registry plans. Pure: reads files, never touches Postgres and never imports the demand-lab library.

The data root (~/platform/data on the stage host) holds, today:

    snapshots/<id>                  frozen warehouse extract (parquet + manifest.json)           -> kind 'warehouse'
    derived/<id>                    panels, spells and the backtest cells/outcomes under it       -> kind 'derived'
    vincentral/<id>                 frozen vin-central tables (parquet + manifest.json)           -> kind 'central'
    vincentral/<id>/results         leaderboards, cells and the fits (mutable library output)    -> kind 'results'
    vincentral/<id>/results/models/<target>/<approach>__<fit_key>.pkl                            -> model_version rows
    reference/                      hand-curated unit definitions                                 -> kind 'reference'
    checkpoints/<set>               neural weights; METADATA ONLY (names, sizes), never read     -> kind 'checkpoints'

Anything else at the top level (dealers/ is PII and belongs to the nightly pipeline) is reported as `unregistered`, never read.

`resolve_serving` applies the SAME rules the library uses to pick what it serves (demandlab.api._latest: the newest derived
directory that has backtest/cells_market.parquet; demandlab.vinprice.snap.latest: the newest vincentral directory with a
manifest.json; the reference directory), so snapshot_set #1 is, by construction, "what the live API serves". The golden gate
re-checks that against the library itself.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

from . import tree

SCHEMA = 1
TOOL = "platform_models.registry 1"

#: What the tree hash of each kind covers (recorded in every row).
RULES: dict[str, tree.Rule] = {
    "warehouse": tree.Rule(),
    "derived": tree.Rule(),
    "central": tree.Rule(skip_dirs=("results",)),
    "results": tree.Rule(skip_dirs=("models",)),
    "reference": tree.Rule(),
    "checkpoints": tree.Rule(metadata_only=True),
}
#: A directory of this kind without this file is not complete (status 'partial').
MARKERS = {"warehouse": "manifest.json", "central": "manifest.json", "derived": "spells.parquet"}
TOP_DIRS = {"snapshots": "warehouse", "derived": "derived", "vincentral": "central", "checkpoints": "checkpoints"}
FIT_RE = re.compile(r"^(?P<approach>.+)__(?P<key>[0-9a-f]{16})\.pkl$")
MAX_EMBEDDED_JSON = 64 * 1024
MAX_FILE_LIST = 400


class ScanError(Exception):
    pass


@dataclass
class SnapshotPlan:
    kind: str
    label: str
    rel_path: str
    sha256: str
    n_files: int
    bytes: int
    row_signature: str | None
    manifest: dict
    data_date: dt.date | None
    status: str
    created_at: dt.datetime | None

    @property
    def key(self) -> tuple[str, str]:
        return (self.kind, self.label)


@dataclass
class FitPlan:
    target: str
    approach: str
    fit_key: str
    rel_path: str
    sha256: str
    bytes: int
    created_at: dt.datetime
    is_champion: bool
    fit_version: str | None
    library_versions: dict
    metrics: dict
    central_label: str

    @property
    def key(self) -> tuple[str, str, str]:
        return (self.target, self.approach, self.fit_key)


@dataclass
class ServingPlan:
    warehouse: str | None
    central: str
    derived: str
    reference_hash: str
    notes: list[str] = field(default_factory=list)


@dataclass
class ScanResult:
    root: str
    snapshots: list[SnapshotPlan]
    fits: list[FitPlan]
    serving: ServingPlan | None
    unregistered: list[str]
    notes: list[str]

    def snapshot(self, kind: str, label: str) -> SnapshotPlan | None:
        for s in self.snapshots:
            if s.key == (kind, label):
                return s
        return None


# ---------------------------------------------------------------------------------------------------------------- helpers
def _read_json(p: Path):
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return None


def _parse_dt(v) -> dt.datetime | None:
    if not isinstance(v, str):
        return None
    try:
        d = dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=dt.timezone.utc)


def _parse_date(v) -> dt.date | None:
    if not isinstance(v, str) or len(v) < 10:
        return None
    try:
        return dt.date.fromisoformat(v[:10])
    except ValueError:
        return None


def _utc(ns: int) -> dt.datetime:
    return dt.datetime.fromtimestamp(ns / 1e9, tz=dt.timezone.utc)


def parquet_rows(path: Path) -> int | None:
    """Row count from the parquet footer (no data is read); None when pyarrow or the file is unusable."""
    try:
        import pyarrow.parquet as pq
        return int(pq.ParquetFile(path).metadata.num_rows)
    except Exception:  # noqa: BLE001 - a footer we cannot read is reported as unknown, not as zero
        return None


def _row_signature(tables: dict[str, int | None]) -> str | None:
    if not tables:
        return None
    body = "\n".join(f"{k}\t{v}" for k, v in sorted(tables.items()))
    return hashlib.sha256(body.encode()).hexdigest()


def _complete_dir(d: Path) -> bool:
    return d.is_dir() and not d.is_symlink() and not d.name.endswith(".partial") and not d.name.startswith(".")


# ---------------------------------------------------------------------------------------------------------------- one directory
def plan_directory(root: Path, kind: str, label: str, rel_path: str, *, workers: int = 4) -> SnapshotPlan:
    """Hash one directory under the rule of its kind and collect the facts the registry row carries."""
    rule = RULES[kind]
    d = root / rel_path
    sha, entries = tree.hash_tree(d, rule, workers)
    manifest: dict = {
        "schema": SCHEMA, "tool": TOOL,
        "hash": {"algorithm": ("sha256 over sorted 'size:<bytes>  <path>' lines (metadata only, no file was read)" if rule.metadata_only
                               else "sha256 over sorted '<file sha256>  <path>' lines"), "rule": rule.describe()},
    }
    tables: dict[str, int | None] = {}
    if kind != "checkpoints":
        for e in entries:
            if e.rel.endswith(".parquet"):
                tables[e.rel] = parquet_rows(d / e.rel)
        manifest["tables"] = tables
    embedded: dict[str, object] = {}
    for e in entries:
        base = e.rel.rsplit("/", 1)[-1]
        if base.endswith(".json") and ("manifest" in base) and e.bytes <= MAX_EMBEDDED_JSON:
            j = _read_json(d / e.rel)
            if j is not None:
                embedded[e.rel] = j
    if embedded:
        manifest["source_manifests"] = embedded
    if len(entries) <= MAX_FILE_LIST:
        manifest["files"] = [[e.rel, e.bytes] + ([e.sha256] if e.sha256 else []) for e in entries]
    else:
        manifest["files_omitted"] = len(entries)
    excluded = {}
    for s in rule.skip_dirs:
        sd = d / s
        if sd.is_dir():
            n = nb = 0
            for p in sd.rglob("*"):
                if p.is_file() and not p.is_symlink():
                    n += 1
                    nb += p.stat().st_size
            excluded[s] = {"n_files": n, "bytes": nb, "note": "not part of this hash (mutable library output; registered separately)"}
    if excluded:
        manifest["excluded"] = excluded

    status = "complete"
    marker = MARKERS.get(kind)
    if marker and not (d / marker).is_file():
        status = "partial"
        manifest["incomplete"] = f"{marker} is missing"
    if not entries:
        status = "partial"
        manifest["incomplete"] = "the directory holds no registered file"

    src = embedded.get("manifest.json") if isinstance(embedded.get("manifest.json"), dict) else {}
    created = data_date = None
    if kind == "warehouse":
        created = _parse_dt(src.get("extracted_at"))
        data_date = _parse_date(src.get("cutoff"))
    elif kind == "central":
        created = _parse_dt(src.get("frozen_at"))
        data_date = _parse_date(src.get("frozen_at"))
    elif kind == "derived":
        pm = embedded.get("panel_manifest.json") or {}
        data_date = _parse_date(pm.get("asof")) if isinstance(pm, dict) else None
        if isinstance(pm, dict) and pm.get("snapshot_id"):
            manifest["links"] = {"warehouse": pm["snapshot_id"]}
    if created is None and entries:
        created = _utc(max(e.mtime_ns for e in entries))
    return SnapshotPlan(kind=kind, label=label, rel_path=rel_path, sha256=sha, n_files=len(entries), bytes=sum(e.bytes for e in entries),
                        row_signature=_row_signature(tables), manifest=manifest, data_date=data_date, status=status, created_at=created)


# ---------------------------------------------------------------------------------------------------------------- fits
def _board(results: Path, target: str):
    """(leaderboard rows, provisional?) with the library's rule: an empty truth board is answered by the provisional one."""
    b = _read_json(results / f"leaderboard_{target}.json") or {}
    rows = b.get("leaderboard") or []
    if rows:
        return rows, False, b
    pv = _read_json(results / f"leaderboard_{target}_provisional.json") or {}
    if pv.get("leaderboard"):
        return pv["leaderboard"], True, pv
    return [], False, b


def _fit_version(lab_backend: Path | None) -> str | None:
    """FIT_VERSION of the staged library, read as TEXT from estimate.py (the library is not imported here)."""
    if lab_backend is None:
        return None
    p = lab_backend / "demandlab" / "vinprice" / "estimate.py"
    try:
        m = re.search(r"^FIT_VERSION\s*=\s*(.+?)\s*(?:#.*)?$", p.read_text(), re.M)
    except OSError:
        return None
    return m.group(1).strip().strip("'\"") if m else None


def plan_fits(root: Path, central_label: str, *, lab_backend: Path | None = None, workers: int = 4) -> list[FitPlan]:
    """Every fit pickle of a central snapshot's results as a registry plan.

    is_champion: the newest fit (by mtime) of the champion approach of its target. The champion approach is rank 1 of the target's
    leaderboard (the provisional board when the truth board is empty, flagged validated=false in `metrics`). Which key of the (up to
    three) kept fits the library loads is decided by its fit-key hash; mtime is the registry's best static evidence and the golden
    gate checks it against the fits the library really loads.
    """
    results = root / "vincentral" / central_label / "results"
    mdir = results / "models"
    if not mdir.is_dir():
        return []
    from concurrent.futures import ThreadPoolExecutor
    files: list[tuple[str, str, str, str, Path]] = []
    for tdir in sorted(p for p in mdir.iterdir() if p.is_dir() and not p.name.startswith(".")):
        for f in sorted(tdir.iterdir()):
            if not f.is_file() or f.is_symlink():
                continue
            m = FIT_RE.match(f.name)
            if not m:
                continue          # lock files, temp files and anything that is not a fit
            files.append((tdir.name, m["approach"], m["key"], f.relative_to(root).as_posix(), f))
    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        digests = list(ex.map(lambda t: tree.sha256_file(t[4]), files))
    fv = _fit_version(lab_backend)
    out: list[FitPlan] = []
    by_ta: dict[tuple[str, str], list[int]] = {}
    for i, (t, a, k, rel, f) in enumerate(files):
        by_ta.setdefault((t, a), []).append(i)
    boards = {t: _board(results, t) for t in {f[0] for f in files}}
    for i, (t, a, k, rel, f) in enumerate(files):
        st = f.stat()
        group = sorted(by_ta[(t, a)], key=lambda j: (files[j][4].stat().st_mtime_ns, files[j][2]), reverse=True)
        rank = group.index(i) + 1
        rows, provisional, board = boards[t]
        champ = next((r.get("approach") for r in rows if r.get("rank") == 1), rows[0].get("approach") if rows else None)
        row = next((r for r in rows if r.get("approach") == a), None)
        newest = rank == 1
        metrics = {
            "mtime_rank_in_approach": rank, "n_keys_for_approach": len(group), "newest_of_approach": newest,
            "leaderboard": ({k2: row[k2] for k2 in ("rank", "n", "crps", "mape", "mdape", "bias", "cov50", "cov80", "cov90", "family") if k2 in row}
                            if row else None),
            "validated": bool(rows) and not provisional, "provisional": provisional,
            "board_computed_at": board.get("computed_at") if isinstance(board, dict) else None,
            "champion_rule": "newest fit of the rank-1 approach of the target's leaderboard",
        }
        out.append(FitPlan(target=t, approach=a, fit_key=k, rel_path=rel, sha256=digests[i], bytes=st.st_size,
                           created_at=_utc(st.st_mtime_ns), is_champion=bool(champ == a and newest), fit_version=fv,
                           library_versions={}, metrics=metrics, central_label=central_label))
    return out


# ---------------------------------------------------------------------------------------------------------------- the data root
def list_labels(root: Path, top: str) -> list[str]:
    d = root / top
    if not d.is_dir():
        return []
    return sorted(p.name for p in d.iterdir() if _complete_dir(p))


def resolve_serving(root: Path) -> tuple[str | None, str | None, list[str]]:
    """(derived label, central label, notes) the library serves from this data root (see the module docstring)."""
    notes: list[str] = []
    derived = [n for n in list_labels(root, "derived")
               if (root / "derived" / n / "spells.parquet").exists() and (root / "derived" / n / "backtest" / "cells_market.parquet").exists()]
    central = [n for n in list_labels(root, "vincentral") if (root / "vincentral" / n / "manifest.json").exists()]
    if not derived:
        notes.append("no derived snapshot with spells.parquet and backtest/cells_market.parquet")
    if not central:
        notes.append("no vincentral snapshot with manifest.json")
    return (derived[-1] if derived else None), (central[-1] if central else None), notes


def scan_data_root(root: str | os.PathLike, *, lab_backend: str | os.PathLike | None = None, workers: int = 4,
                   progress=None) -> ScanResult:
    root_p = Path(os.path.realpath(root))
    if not root_p.is_dir():
        raise ScanError(f"{root_p} is not a directory")
    say = progress or (lambda *_: None)
    snaps: list[SnapshotPlan] = []
    fits: list[FitPlan] = []
    unregistered: list[str] = []
    notes: list[str] = []
    for top in sorted(p.name for p in root_p.iterdir()):
        p = root_p / top
        if top in ("reference", "CURRENT.json") or top.startswith(".") or p.name.endswith(".partial"):
            continue
        if top not in TOP_DIRS:
            unregistered.append(top + ("/" if p.is_dir() else ""))
    for top, kind in TOP_DIRS.items():
        for label in list_labels(root_p, top):
            say(f"hashing {kind} {label}")
            snaps.append(plan_directory(root_p, kind, label, f"{top}/{label}", workers=workers))
            if kind == "central":
                if (root_p / top / label / "results").is_dir():
                    say(f"hashing results of {label}")
                    snaps.append(plan_directory(root_p, "results", label, f"{top}/{label}/results", workers=workers))
                    say(f"hashing fits of {label}")
                    fits.extend(plan_fits(root_p, label, lab_backend=Path(lab_backend) if lab_backend else None, workers=workers))
    ref_sha = None
    if (root_p / "reference").is_dir():
        say("hashing reference")
        ref = plan_directory(root_p, "reference", "pending", "reference", workers=workers)
        ref_sha = ref.sha256
        ref.label = ref_sha[:16]
        snaps.append(ref)
    derived, central, n = resolve_serving(root_p)
    notes.extend(n)
    serving = None
    if derived and central and ref_sha:
        dplan = next(s for s in snaps if s.key == ("derived", derived))
        wh = (dplan.manifest.get("links") or {}).get("warehouse") or derived
        has_wh = any(s.key == ("warehouse", wh) for s in snaps)
        sn: list[str] = []
        if not has_wh:
            sn.append(f"no warehouse snapshot '{wh}' for derived '{derived}'; the set has no warehouse_id")
        serving = ServingPlan(warehouse=wh if has_wh else None, central=central, derived=derived, reference_hash=ref_sha, notes=sn)
    return ScanResult(root=str(root_p), snapshots=snaps, fits=fits, serving=serving, unregistered=unregistered, notes=notes)
