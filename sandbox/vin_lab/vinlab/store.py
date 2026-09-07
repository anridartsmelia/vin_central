"""Run persistence.

Each analysis is written once, into its own timestamped directory, and never
modified — a re-run of the same VIN creates a new record. That mirrors the
production design: assessments are immutable so "what did we decide in March,
and why?" always has an answer.

The JSON is the source of truth; markdown and PDF are rendered from it, so a
template change can re-render the whole history with no API calls.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

RUN_FMT = "%Y%m%d-%H%M%S"


@dataclass
class RunRecord:
    vin: str
    run_id: str
    created_at: str
    vehicle: str
    coverage: str
    verdict: str | None
    reason_codes: list[str]
    doll_confidence: float | None
    findings: int
    usd: float
    dir: Path

    @property
    def has_damage(self) -> bool:
        return (self.dir / "damage.md").exists()

    def to_json(self) -> dict:
        d = {k: v for k, v in self.__dict__.items() if k != "dir"}
        d["has_damage"] = self.has_damage
        d["has_pdf"] = (self.dir / "report.pdf").exists()
        return d


def new_run_dir(out_root: Path, vin: str) -> tuple[Path, str]:
    run_id = datetime.now(timezone.utc).strftime(RUN_FMT)
    d = out_root / vin / run_id
    d.mkdir(parents=True, exist_ok=True)
    return d, run_id


def save(run_dir: Path, payload: dict) -> None:
    """Write the full structured record. Sorted keys keep diffs readable."""
    (run_dir / "assessment.json").write_text(
        json.dumps(payload, indent=2, sort_keys=True, default=str)
    )


def load(run_dir: Path) -> dict | None:
    f = run_dir / "assessment.json"
    if not f.is_file():
        return None
    try:
        return json.loads(f.read_text())
    except json.JSONDecodeError:
        return None


def _record(vin: str, run_dir: Path) -> RunRecord | None:
    data = load(run_dir)
    if not data:
        return None
    g = data.get("guarantee") or {}
    d = data.get("damage") or {}
    return RunRecord(
        vin=vin,
        run_id=run_dir.name,
        created_at=data.get("created_at", ""),
        vehicle=data.get("vehicle", ""),
        coverage=data.get("coverage", ""),
        verdict=g.get("verdict"),
        reason_codes=g.get("reason_codes", []),
        doll_confidence=g.get("doll_confidence"),
        findings=len(d.get("findings", [])),
        usd=(data.get("usage") or {}).get("usd", 0.0),
        dir=run_dir,
    )


def history(out_root: Path, vin: str | None = None, limit: int = 100) -> list[RunRecord]:
    """Every stored run, newest first. Optionally filtered to one VIN."""
    if not out_root.is_dir():
        return []
    runs: list[RunRecord] = []
    vin_dirs = [out_root / vin] if vin else sorted(out_root.iterdir())
    for vd in vin_dirs:
        if not vd.is_dir():
            continue
        for rd in sorted(vd.iterdir(), reverse=True):
            if not rd.is_dir():
                continue
            rec = _record(vd.name, rd)
            if rec:
                runs.append(rec)
    runs.sort(key=lambda r: r.created_at, reverse=True)
    return runs[:limit]


def find_run(out_root: Path, vin: str, run_id: str) -> Path | None:
    d = out_root / vin / run_id
    return d if (d / "assessment.json").is_file() else None
