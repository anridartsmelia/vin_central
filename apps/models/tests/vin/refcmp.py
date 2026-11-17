#!/usr/bin/env python3
"""The new resolver against the OLD Oracle's resolver, VIN by VIN, on the stage copy of vin-central. RUNS ON THE GPU HOST ONLY (tools/ci/p27/refcmp.sh).

    refcmp.py [--all] [--out FILE]

What it compares. `vinoracle.resolve.profile(vin)` (the staged copy of the live Oracle's code, UNMODIFIED, reading the base tables with upper(vin) = upper($1) through the
stage database) against `platform_models.server.vin.resolver.fetch_profile` (the view v_vehicle_profile_v1 through the pooled read-only connection as vin_models). Both read
the SAME database, the stage cluster on port 5434; neither reads the live cluster and nothing is sent to the live Oracle (this is its code, imported, not its HTTP API).

    * the 100 baseline VINs (the baseline set: ~/platform/baseline/vins100/<VIN>.json names, which include the VIN the Oracle does not have, a bad VIN and the non-cars);
    * with --all, every VIN of vehicles plus the one orphan VIN that has attributes and no vehicles row.

For each VIN the two `Profile.to_dict()` are equal after two normalisations that are the PLAN's changes, listed here so they cannot grow unnoticed:
    (1) each claim of the new profile also has `observed_at` (answer-contract.md section 8): removed before comparing;
    (2) `is_car` and `not_a_car_reason` come from the library's CAR_MAKES now, not the Oracle's blacklist: compared as a pair and classified, never ignored.
The only other expected difference is the orphan VIN (found by the Oracle, not by the view).

Exit 0 when nothing is unexplained. Nothing here prints a DSN: they are read from the environment (DSN_ORACLE_REF, DATABASE_URL_MODELS) set by the wrapper from mode-600 env files.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path


def need(name: str) -> str:
    v = os.environ.get(name)
    if not v:
        sys.exit(f"{name} is not set (the wrapper tools/ci/p27/refcmp.sh sets it from the mode-600 env files)")
    return v


def port_of(dsn: str) -> str:
    from psycopg.conninfo import conninfo_to_dict
    return str(conninfo_to_dict(dsn).get("port"))


def strip_claims(d: dict) -> dict:
    out = json.loads(json.dumps(d))
    for f in out.get("fields", {}).values():
        for c in f.get("claims", []):
            c.pop("observed_at", None)
    return out


def paths(a, b, p="") -> list[str]:
    if type(a) is not type(b):
        return [p or "/"]
    if isinstance(a, dict):
        out = []
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b:
                out.append(f"{p}/{k}")
            else:
                out += paths(a[k], b[k], f"{p}/{k}")
        return out
    if isinstance(a, list):
        if len(a) != len(b):
            return [p or "/"]
        out = []
        for i, (x, y) in enumerate(zip(a, b)):
            out += paths(x, y, f"{p}[{i}]")
        return out
    return [] if a == b else [p or "/"]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--out")
    a = ap.parse_args()

    ref_dsn = need("DSN_ORACLE_REF")
    need("DATABASE_URL_MODELS")
    for k, d in (("DSN_ORACLE_REF", ref_dsn), ("DATABASE_URL_MODELS", os.environ["DATABASE_URL_MODELS"])):
        if port_of(d) != "5434":
            sys.exit(f"{k} does not name the stage cluster (port 5434): refusing to run")
    os.environ["VIN_CENTRAL_DSN"] = ref_dsn                 # BEFORE the Oracle's sources module is imported: its default DSN is the live cluster
    os.environ.setdefault("VIN_STAGE", "1")
    oracle_root = Path(os.environ["ORACLE_BACKEND"])
    sys.path.insert(0, str(oracle_root))
    from vinoracle import resolve as oracle_resolve, sources as oracle_sources
    assert port_of(oracle_sources.DSN) == "5434", "the Oracle's DSN is not the stage cluster"

    from platform_models.server.vin import db, resolver

    import psycopg
    with psycopg.connect(ref_dsn, connect_timeout=5) as c, c.cursor() as cur:
        cur.execute("SELECT vin FROM public.vehicles ORDER BY vin")
        all_vins = [r[0] for r in cur.fetchall()]
        cur.execute("SELECT DISTINCT a.vin FROM public.vehicle_attributes a LEFT JOIN public.vehicles v ON v.vin = a.vin WHERE v.vin IS NULL ORDER BY 1")
        orphans = [r[0] for r in cur.fetchall()]
    base = Path(os.environ.get("BASELINE_DIR", Path.home() / "platform" / "baseline")) / "vins100"
    base_vins = sorted(f.stem for f in base.glob("*.json")) if base.exists() else []
    vins = sorted(set(base_vins) | (set(all_vins) | set(orphans) if a.all else set()))
    print(f"comparing {len(vins)} VINs ({len(base_vins)} baseline, {len(all_vins)} in vehicles, {len(orphans)} orphan) on the stage cluster", flush=True)

    counts = Counter()
    unexplained: list[tuple[str, list[str]]] = []
    car_deltas: list[tuple[str, str, str, str]] = []
    t_old = t_new = 0.0
    pool = db.pool()
    for vin in vins:
        t0 = time.perf_counter()
        old = oracle_resolve.profile(vin)
        t1 = time.perf_counter()
        new = pool.call(lambda conn: resolver.fetch_profile(conn, vin))
        t2 = time.perf_counter()
        t_old += t1 - t0
        t_new += t2 - t1
        if not old.found and new is None:
            counts["both not found"] += 1
            continue
        if old.found and new is None:
            counts["found by the Oracle only"] += 1
            if vin not in orphans:
                unexplained.append((vin, ["old found, new not found, and the VIN is not an orphan"]))
            continue
        if not old.found and new is not None:
            unexplained.append((vin, ["new found, old not found"]))
            continue
        o, n = strip_claims(old.to_dict()), strip_claims(new.to_dict())
        oc, nc = (o.pop("is_car"), o.pop("not_a_car_reason")), (n.pop("is_car"), n.pop("not_a_car_reason"))
        diff = paths(o, n)
        if diff:
            unexplained.append((vin, diff[:8]))
            continue
        counts["profiles equal"] += 1
        if oc == nc:
            counts["  and is_car equal"] += 1
        elif oc[0] and not nc[0]:
            counts["  car in the Oracle, refused by the library list"] += 1
            car_deltas.append((vin, n["make"] or "", oc[1] or "(a car)", nc[1]))
        elif (not oc[0]) and nc[0]:
            unexplained.append((vin, ["the Oracle's blacklist refused a make the library prices"]))
        else:
            counts["  not a car in both, sentence differs"] += 1
            car_deltas.append((vin, n["make"] or "", oc[1], nc[1]))
    print("")
    for k, v in sorted(counts.items()):
        print(f"   {k}: {v}")
    print(f"   seconds: old resolver {t_old:.1f} ({t_old / max(1, len(vins)) * 1000:.1f} ms/VIN), new resolver {t_new:.1f} ({t_new / max(1, len(vins)) * 1000:.1f} ms/VIN)")
    by_make = Counter((m, o, nw) for _, m, o, nw in car_deltas)
    for (m, o, nw), n_ in sorted(by_make.items()):
        print(f"   is_car delta x{n_}: make {m!r}: Oracle {o!r} -> library {nw!r}")
    print(f"   orphan VINs (attributes, no vehicles row): {orphans}")
    for vin, d in unexplained[:20]:
        print(f"   UNEXPLAINED {vin}: {d}")
    if a.out:
        Path(a.out).write_text(json.dumps({"compared": len(vins), "counts": counts, "unexplained": unexplained, "is_car_deltas": car_deltas, "orphans": orphans}, indent=1, default=str))
    ok = not unexplained
    print(f"refcmp: {'OK' if ok else 'FAILED'}: {counts['profiles equal']} profiles equal of {len(vins)} compared, {len(unexplained)} unexplained")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
