#!/usr/bin/env python3
"""Golden numbers and baseline parity on the staged library and the stage data (verification). Runs on the HOST only.

What it does, in-process (no port is opened, nothing is started):
  1. runs the startup assert (the staged library, the stage data root);
  2. replays the P0.7 route table against `demandlab.api.app` through a TestClient, with the baseline's explicit as_of values
     (snapshot as-of for the legacy routes, the baseline as_of for /api/vinprice*), and writes the bodies in the capture layout
     (OUT/routes/<id>.json);
  3. compares each body's canonical sha256 with the live baseline (~/platform/baseline/routes/<id>.canon.sha256), using the
     same canonicalisation as tools/baseline/compare.py;
  4. runs the P0.7 golden assertions (tools/baseline/golden.py): the price engine's own golden Camry from the package CSV
     (s3 = $6,437 +- 1 and the ten other numbers of golden/price_assertions.json), the Lab price route Camry [XV50] 2015/120,000 = $6,762,
     the champions (resale blend, new blend_hedonic_gbm, auction gbm_noretail) and the market policy pick (mixture_equal);
  5. records whether a cold refit happened: new fit pickles under the stage data root mean a fit key differs from the cached one.

Routes of class `paid` are never called; class `warm` routes are skipped unless --warm (they build large caches).
Exit 0 only when every golden assertion holds, every replayed route equals the baseline and no fit file was written.

    golden_check.py --out DIR [--baseline ~/platform/baseline] [--tools ~/platform/tools/baseline] [--package ~/price-engine-package]
                    [--warm] [--skip ID ...]
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import sys
import time
from pathlib import Path


def load(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


#: Routes whose answer depends on the live VIN Oracle (a VIN is decoded through it; without it the snapshot answers instead and the
#: body legitimately differs). The stage has no Oracle yet, and this check never calls the live one.
NEEDS_ORACLE = {"vinprice"}
#: Keys that only say where the Oracle is. Removed from both sides before comparing (route id -> key paths).
ORACLE_ENV = {"vinprice_meta": [("oracle", "reachable"), ("oracle", "url")]}


def _drop(raw: bytes, paths) -> bytes:
    o = json.loads(raw)
    for path in paths:
        d = o
        for k in path[:-1]:
            d = d.get(k, {}) if isinstance(d, dict) else {}
        if isinstance(d, dict):
            d.pop(path[-1], None)
    return json.dumps(o).encode()


def fit_files(root: Path) -> dict:
    out = {}
    for p in root.rglob("*.pkl"):
        try:
            st = p.stat()
            out[str(p)] = (st.st_size, st.st_mtime_ns)
        except OSError:
            pass
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--baseline", type=Path, default=Path.home() / "platform" / "baseline")
    ap.add_argument("--tools", type=Path, default=Path.home() / "platform" / "tools" / "baseline")
    ap.add_argument("--package", type=Path, default=Path.home() / "price-engine-package")
    ap.add_argument("--warm", action="store_true")
    ap.add_argument("--skip", action="append", default=[])
    a = ap.parse_args()

    os.environ.setdefault("VINPRICE_WARM", "0")
    os.environ.setdefault("VIN_ORACLE_URL", "http://127.0.0.1:9")
    from platform_models import startup_assert
    startup_assert.enforce()
    import demandlab.config as cfg
    data_root = Path(os.path.realpath(cfg.DATA_DIR))

    compare = load(a.tools / "compare.py", "p07_compare")
    golden = load(a.tools / "golden.py", "p07_golden")
    meta = json.loads((a.baseline / "as_of.json").read_text())
    asof, snap = meta["explicit_as_of_vinprice"], meta["snapshot_asof_legacy_routes"]

    from fastapi.testclient import TestClient
    from demandlab import api
    client = TestClient(api.app, raise_server_exceptions=False)

    live_meta = client.get("/api/meta").json()
    print(f"stage snapshot as-of {live_meta.get('asof')} (baseline legacy as-of {snap}); explicit as_of {asof}")
    before = fit_files(data_root)

    (a.out / "routes").mkdir(parents=True, exist_ok=True)
    rows, bad = [], 0
    table = [l.rstrip("\n").split("\t") for l in (a.tools / "routes.tsv").read_text().splitlines() if l.strip() and not l.startswith("#")]
    for rid, det, cls, path in table:
        if cls == "paid" or (cls == "warm" and not a.warm) or rid in a.skip or rid in NEEDS_ORACLE:
            why = "needs VIN Oracle (not staged until Phase 2)" if rid in NEEDS_ORACLE else "paid, warm or --skip"
            rows.append((rid, cls, f"skipped: {why}", "", "", 0.0))
            print(f"skip {rid:30s} {why}")
            continue
        path = path.replace("{SNAP}", snap).replace("{ASOF}", asof)
        t0 = time.time()
        r = client.get(path)
        # a fresh process has not built the price datasets: the API answers "warming" and builds them in the background (the live
        # process was pre-warmed). That is a state, not a number: wait for it, at most 15 minutes, then compare.
        while b'"warming":true' in r.content and time.time() - t0 < 900:
            time.sleep(10)
            r = client.get(path)
        secs = time.time() - t0
        f = a.out / "routes" / f"{rid}.json"
        f.write_bytes(r.content)
        # both sides go through the CURRENT canonicalisation (compare.py), from the raw baseline body: the stored canon hash of a
        # route was written before route-specific volatile keys (models_card* computed_at) were added to compare.py
        base_body = a.baseline / "routes" / f"{rid}.json"
        want_raw = base_body.read_bytes() if base_body.exists() else b""
        got_raw = r.content
        if rid in ORACLE_ENV and want_raw:        # the stage has no VIN Oracle: only these keys may differ
            want_raw, got_raw = (_drop(b, ORACLE_ENV[rid]) for b in (want_raw, got_raw))
        want = hashlib.sha256(compare.canon_bytes(want_raw, rid)).hexdigest() if want_raw else ""
        got = hashlib.sha256(compare.canon_bytes(got_raw, rid)).hexdigest()
        ok = r.status_code == 200 and got == want
        bad += (not ok)
        rows.append((rid, cls, "ok" if ok else f"DIFF http {r.status_code}", got[:12], want[:12], secs))
        print(f"{'ok  ' if ok else 'FAIL'} {rid:30s} http {r.status_code} {len(r.content):8d} B {secs:6.1f}s canon {got[:12]} baseline {want[:12]}", flush=True)

    print()
    print("golden assertions (tools/baseline/golden.py on the replayed bodies and the price engine package):")
    gold_rc = golden.main(str(a.out), str(a.package))
    g = json.loads((a.out / "golden_camry.json").read_text())
    for c in g.get("checks", []):
        print(f"  {'ok  ' if c['ok'] else 'FAIL'} {c['name']:32s} actual {c['actual']!r:>14} expected {c['expected']!r} (+-{c['tolerance']})")

    after = fit_files(data_root)
    new = sorted(set(after) - set(before))
    changed = sorted(p for p in before if p in after and before[p] != after[p])
    print()
    print(f"fit pickles under the stage data root: {len(before)} before, {len(after)} after, {len(new)} new, {len(changed)} rewritten")
    for p in (new + changed)[:10]:
        print(f"  FAIL a fit was written: {p}")
    refit = bool(new or changed)

    n_ok = sum(1 for r in rows if r[2] == "ok")
    n_skip = sum(1 for r in rows if r[2].startswith("skipped"))
    print(f"\nroutes: {n_ok} equal to the baseline, {bad} different, {n_skip} skipped (paid, warm or --skip)")
    (a.out / "golden-report.json").write_text(json.dumps({"routes": rows, "golden_rc": gold_rc, "new_fits": new, "rewritten_fits": changed,
                                                         "golden_all_ok": g.get("all_ok")}, indent=1))
    failed = bool(bad or gold_rc or refit)
    print("golden_check: " + ("ALL GOLDEN NUMBERS REPRODUCE, every replayed route equals the baseline, no fit was rewritten" if not failed else "FAILED"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
