"""Test helpers: a small synthetic data root with the same layout as ~/platform/data, built with pandas/pyarrow.

Nothing here knows a real label or a real number. Run on the host only (the venv has pandas and pyarrow)."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
import time
from pathlib import Path

import pandas as pd

from platform_models.registry import tree  # noqa: F401  (import check: the package resolves)


def scratch_dir(prefix: str) -> Path:
    base = Path(os.environ.get("VIN_PLATFORM_HOME") or Path.home() / "platform") / "scratch" / "p13"
    base.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix=prefix, dir=base))


def write_parquet(path: Path, rows: int, cols: tuple[str, ...] = ("a", "b")) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({c: range(rows) for c in cols}).to_parquet(path, index=False)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def add_generation(root: Path, *, warehouse: str, derived: str, central: str, scale: float = 1.0, asof: str = "2026-10-12",
                   frozen: str = "2026-10-19T00:56:20+00:00", fits: bool = True, fit_ids: tuple[str, ...] = ("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb")) -> None:
    """Add one consistent set of directories (warehouse snapshot, derived, central with results and fits) to the root."""
    n = lambda k: max(1, int(k * scale))  # noqa: E731
    w = root / "snapshots" / warehouse
    write_parquet(w / "automarket.parquet", n(100))
    man = {"snapshot_id": warehouse, "cutoff": f"{asof} 09:07:15", "extracted_at": f"{asof}T09:07:15+00:00",
           "tables": {"automarket": {"file": "automarket.parquet", "sha256": sha(w / "automarket.parquet"), "signature": {"rows": n(100)}}}}
    (w / "manifest.json").write_text(json.dumps(man))
    d = root / "derived" / derived
    write_parquet(d / "spells.parquet", n(50))
    write_parquet(d / "panel_unit.parquet", n(30))
    write_parquet(d / "backtest" / "cells_market.parquet", n(20))
    (d / "panel_manifest.json").write_text(json.dumps({"snapshot_id": warehouse, "asof": asof}))
    (d / "backtest" / "outcomes_market.json").write_text(json.dumps({"x": 1}))
    (d / "backtest" / ".outcomes_market.lock").write_text("")
    c = root / "vincentral" / central
    write_parquet(c / "vehicles.parquet", n(80))
    write_parquet(c / "copart_lots.parquet", n(40))
    (c / "manifest.json").write_text(json.dumps({"source": "test", "frozen_at": frozen, "tables": {"vehicles": {"rows": n(80)}}}))
    r = c / "results"
    write_parquet(r / "cells_resale.parquet", n(10))
    lb = lambda names: {"target": "x", "computed_at": "2026-10-19T03:32:43+00:00", "leaderboard": [  # noqa: E731
        {"approach": a, "rank": i + 1, "n": 10, "crps": 1.0 + i} for i, a in enumerate(names)]}
    (r / "leaderboard_resale.json").write_text(json.dumps(lb(["blend", "hedonic"])))
    (r / "leaderboard_new.json").write_text(json.dumps(lb(["blend_hedonic_gbm", "hedonic_ols"])))
    (r / "leaderboard_auction.json").write_text(json.dumps({"target": "auction", "leaderboard": []}))
    (r / "leaderboard_auction_provisional.json").write_text(json.dumps(lb(["gbm_noretail", "knn_noretail"])))
    if fits:
        now = time.time()
        for tgt, approaches in (("resale", ("blend", "hedonic")), ("new", ("blend_hedonic_gbm", "hedonic_ols")), ("auction", ("gbm_noretail", "knn_noretail"))):
            for a in approaches:
                for i, fid in enumerate(fit_ids):
                    p = r / "models" / tgt / f"{a}__{fid}.pkl"
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_bytes(f"{tgt}/{a}/{fid}/{central}".encode() * 10)
                    os.utime(p, (now - 100 * (len(fit_ids) - i), now - 100 * (len(fit_ids) - i)))   # later key = newer file
                (r / "models" / tgt / f".{a}.lock").write_text("")


def make_root(path: Path | None = None, **kw) -> Path:
    root = path or scratch_dir("root-")
    root.mkdir(parents=True, exist_ok=True)
    ref = root / "reference"
    ref.mkdir(exist_ok=True)
    (ref / "Generation_Map.json").write_text(json.dumps({"models": 1}))
    (ref / "PROVENANCE.md").write_text("test reference\n")
    add_generation(root, warehouse=kw.pop("warehouse", "2026-10-11T09-07Z"), derived=kw.pop("derived", "2026-10-11T09-07Z"),
                   central=kw.pop("central", "2026-10-19T00-56Z"), **kw)
    return root


def fake_golden(ok: bool = True, **extra):
    """A golden runner that returns a canned result; records the sets it was asked about."""
    calls: list[dict] = []

    def run(s: dict) -> dict:
        calls.append({"derived": s["derived"]["label"], "central": s["central"]["label"]})
        if ok:
            return {"ok": True, "n_checks": 3, "hard_failed": [], "drift": [], "checks": [], "fits": {"loaded": [], "written": []}, "library": {}, **extra}
        return {"ok": False, "n_checks": 3, "hard_failed": ["champion.resale"], "drift": [], "checks": [], "fits": {"loaded": [], "written": []}, **extra}
    run.calls = calls
    return run


def cleanup(*paths: Path) -> None:
    for p in paths:
        shutil.rmtree(p, ignore_errors=True)
