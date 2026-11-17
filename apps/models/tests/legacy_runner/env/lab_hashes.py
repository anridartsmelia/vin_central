#!/usr/bin/env python3
"""The modules hashed into the fit key, as files: staged lab copy versus the live mirror (precondition of every Phase 2 package).

Runs on the HOST in ~/platform/venv-models with PYTHONPATH = the STAGED lab backend. It imports demandlab.vinprice.estimate from
the staged copy and asks it which modules a fit depends on (estimate._hashed_modules(target) for every target in
demandlab.vinprice.backtest.TARGETS, plus estimate itself, whose `_fitted` source is also in the key), so the list is generated from
estimate.py, never typed here. For each module it records the sha256 of the staged file and of the same file in the live mirror
(read-only: bytes are read, nothing is written there) and requires them to be equal. It also compares estimate._source_digest()
(the "code stamp" over vinprice/**.py and price, price_approaches, maxbid) with the same algorithm run over the live files.

    lab_hashes.py --live-backend ~/vin-demand-lab/backend [--write MANIFEST]       exit 0 equal, 1 any difference

The manifest has one line per module: "<sha256>  <module>  <path relative to backend/>".
"""
from __future__ import annotations

import argparse
import hashlib
import importlib
import sys
from pathlib import Path


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--live-backend", required=True, type=Path)
    ap.add_argument("--write", type=Path)
    a = ap.parse_args()

    from demandlab.vinprice import estimate as E
    from demandlab.vinprice.backtest import TARGETS
    backend = Path(E.__file__).resolve().parents[2]            # releases/<label>/lab/backend
    names = set()
    for t in TARGETS:
        names |= set(E._hashed_modules(t))
    names.add(E.__name__)
    rows, bad = [], 0
    for m in sorted(names):
        f = Path(importlib.import_module(m).__file__).resolve()
        rel = f.relative_to(backend)
        live = a.live_backend / rel
        s_stage = sha256(f)
        s_live = sha256(live) if live.exists() else "MISSING"
        ok = s_stage == s_live
        bad += (not ok)
        rows.append((m, str(rel), s_stage, s_live, ok))
    print(f"fit-key modules (generated from estimate._hashed_modules over targets {sorted(TARGETS)} plus estimate): {len(rows)}")
    for m, rel, s1, s2, ok in rows:
        print(f"{'ok  ' if ok else 'FAIL'} {m:42s} {s1[:16]}  live {s2[:16]}  {rel}")

    # the code stamp: same algorithm as estimate._source_digest, over the live files
    root = a.live_backend / "demandlab" / "vinprice"
    files = sorted(root.rglob("*.py")) + [root.parent / n for n in ("price.py", "price_approaches.py", "maxbid.py")]
    h = hashlib.sha1()
    for p in files:
        try:
            h.update(p.read_bytes())
        except OSError:
            pass
    live_digest, stage_digest = h.hexdigest()[:12], E._source_digest()
    print(f"{'ok  ' if live_digest == stage_digest else 'FAIL'} code stamp (estimate._source_digest): staged {stage_digest} live {live_digest}")
    bad += (live_digest != stage_digest)
    print(f"code hashes per target (inputs: those sources + scikit-learn {__import__('sklearn').__version__} + FIT_VERSION {E.FIT_VERSION}): "
          + ", ".join(f"{t}={E._code_hash(t)}" for t in sorted(TARGETS)))
    if a.write:
        a.write.write_text("".join(f"{s1}  {m}  {rel}\n" for m, rel, s1, _, _ in rows))
        print(f"manifest written: {a.write}")
    print("lab_hashes: " + ("all fit-key modules equal the live mirror" if not bad else f"{bad} DIFFERENCE(S)"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
