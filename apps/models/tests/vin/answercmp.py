#!/usr/bin/env python3
"""Phase 2 review: the fold-in's /m/vin answer against the OLD Oracle's answer, field by field, on the 100 baseline VINs. RUNS ON THE GPU HOST ONLY
(tools/ci/p27/answercmp.sh).

    answercmp.py --answers DIR [--out FILE] [--limit N]

DIR holds the fold-in's answers, saved through the whole stage door by apps/backend/test/stage-vin-answers.js (`<VIN>.bare.json`, `<VIN>.r1500.json`: no repair figure, and
repair=1500). The OLD side is the Oracle's own code (the staged copy of the live Oracle, byte-identical to ~/vin-oracle) imported and run IN-PROCESS against the STAGE database
through the read-only role vin_backup: `vinoracle.api.lookup(vin, repair=...)`, the function behind GET /api/vin/{vin}. It never speaks HTTP and never touches the live
cluster or the live Oracle (the wrapper refuses a DSN whose port is not 5434). The library it prices with is the staged copy, UNMODIFIED, on the stage data root.

Every leaf value that differs is CLASSIFIED, and anything not classified is a DEFECT (printed with its path and both values; exit code 1):

    bid_age       the fold-in does not use a bid that is stale, ageless, or on a closed lot long ago (answer-contract section 8); the Oracle did. PROVEN, not assumed: the
                  difference must disappear when the Oracle is run again with that bid removed from the profile
    new_members   members and keys the contract adds (meta, deal_validation, live_bid, validation, max_bid basis/reference, text_lang, snapshot notes)
    unit_match    the Oracle's separate matcher is gone: `match` comes from the library's own identity (answer-contract section 10, "unit-match fix")
    price_path    the Oracle's own month-by-month curve (price_path.py) is not ported: the library's own path is served
    forecasts     the Oracle called the price engine for duration/outlook/volume; the fold-in uses the store the process holds (forecasts.py, not ported 1:1)
    volatile      wall-clock keys are removed before comparing (seconds, timing_s, fit_s, cache, warming, computed_at)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import Counter, defaultdict
from copy import deepcopy
from pathlib import Path

VOLATILE = {"seconds", "timing_s", "fit_s", "cache", "warming", "computed_at", "request_id", "rid"}
MEMBERS = ("profile", "match", "forecasts", "price_path", "max_bid", "verdict", "prices")


def need(name: str) -> str:
    v = os.environ.get(name)
    if not v:
        sys.exit(f"{name} is not set (the wrapper tools/ci/p27/answercmp.sh sets it from the mode-600 env files)")
    return v


def port_of(dsn: str) -> str:
    from psycopg.conninfo import conninfo_to_dict
    return str(conninfo_to_dict(dsn).get("port"))


def clean(o):
    """Drop the wall-clock keys everywhere and the time a claim was observed; 1.0 and 1 compare equal."""
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items() if k not in VOLATILE and k != "observed_at"}
    if isinstance(o, list):
        return [clean(v) for v in o]
    if isinstance(o, float) and o == int(o):
        return int(o)
    return o


def paths(a, b, p=""):
    """[(path, old, new)] of every leaf that differs; a missing key shows as '(absent)'."""
    if type(a) is not type(b):
        return [(p or "/", a, b)]
    if isinstance(a, dict):
        out = []
        for k in sorted(set(a) | set(b)):
            if k not in a:
                out.append((f"{p}/{k}", "(absent)", b[k]))
            elif k not in b:
                out.append((f"{p}/{k}", a[k], "(absent)"))
            else:
                out += paths(a[k], b[k], f"{p}/{k}")
        return out
    if isinstance(a, list):
        if len(a) != len(b):
            return [(p or "/", f"list of {len(a)}", f"list of {len(b)}")]
        out = []
        for i, (x, y) in enumerate(zip(a, b)):
            out += paths(x, y, f"{p}[{i}]")
        return out
    return [] if a == b else [(p or "/", a, b)]


def short(v, n=96):
    s = v if isinstance(v, str) else json.dumps(v, default=str)
    return s if len(s) <= n else s[: n - 1] + "…"


def classify(path: str, bidless_equal: bool) -> str:
    top = path.split("/")[1].split("[")[0]
    if bidless_equal:
        return "bid_age"
    if top == "match":
        return "unit_match"
    if top == "price_path":
        return "price_path"
    if top == "forecasts":
        return "forecasts"
    if top in ("meta", "deal_validation", "snapshot_note", "snapshot_why"):
        return "new_members"
    if path.startswith(("/max_bid/data/basis", "/max_bid/data/reference", "/max_bid/data/validation")):
        return "new_members"
    if path.startswith(("/verdict/live_bid", "/verdict/validation", "/verdict/text_lang", "/verdict/headline_basis")) or "/text_lang" in path:
        return "new_members"
    return "defect"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--answers", required=True)
    ap.add_argument("--out")
    ap.add_argument("--limit", type=int, default=100000, help="number of answer files")
    a = ap.parse_args()

    ref_dsn = need("DSN_ORACLE_REF")
    if port_of(ref_dsn) != "5434":
        sys.exit("DSN_ORACLE_REF does not name the stage cluster (port 5434): refusing to run")
    os.environ["VIN_CENTRAL_DSN"] = ref_dsn                 # BEFORE the Oracle's modules are imported: their default DSN is the live cluster
    os.environ.setdefault("VIN_STAGE", "1")
    sys.path.insert(0, os.environ["ORACLE_BACKEND"])
    from vinoracle import api as oapi, prices as oprices, resolve as oresolve, sources as osources  # noqa: E402
    assert port_of(osources.DSN) == "5434", "the Oracle's DSN is not the stage cluster"
    oprices._estimate_mod().warm_async = lambda snap=None: False       # a fit the disk lacks is never made inside this comparison

    files = [f for f in sorted(Path(a.answers).glob("*.json")) if f.name != "_index.json"][: a.limit]
    counts: Counter = Counter()
    leafs: dict[str, Counter] = defaultdict(Counter)
    examples: dict[str, list] = defaultdict(list)
    defects: list[tuple] = []
    pairs: Counter = Counter()
    heads: Counter = Counter()
    t0 = time.time()
    for f in files:
        vin, variant = f.name.split(".")[0], f.name.split(".")[1]
        new = json.loads(f.read_text())
        repair = 1500.0 if variant == "r1500" else None
        try:
            old = oapi.lookup(vin, repair=repair, mileage_km=None, year=None, lang="en")
        except Exception as e:  # noqa: BLE001 - HTTPException 404 for a VIN the Oracle does not have; anything else is reported
            if getattr(e, "status_code", None) == 404:
                counts["both say not found" if new.get("code") == "vin_not_found" else "Oracle 404, fold-in found"] += 1
                if new.get("code") != "vin_not_found":
                    defects.append((vin, variant, "/", "Oracle: 404", short(new)))
            else:
                counts[f"Oracle raised {type(e).__name__}"] += 1
            continue
        if "verdict" not in new:
            counts["fold-in gave no verdict (an error or a 202 body)"] += 1
            defects.append((vin, variant, "/", "a verdict", short(new)))
            continue
        old = json.loads(json.dumps(old, default=str))
        counts["compared"] += 1
        ov, nv = old.get("verdict") or {}, new.get("verdict") or {}
        pairs[(ov.get("call"), nv.get("call"))] += 1
        heads[(ov.get("headline_code"), nv.get("headline_code"))] += 1
        live = nv.get("live_bid") or {}
        ignored = bool(live.get("present")) and live.get("decision_use") in ("ignored_stale", "ignored_unknown_age")
        diffs = []
        for m in MEMBERS:
            diffs += [(f"/{m}{p}", x, y) for p, x, y in paths(clean(old.get(m)), clean(new.get(m)))]
        if not diffs:
            counts["identical in every compared member"] += 1
            continue
        # the proof of bid_age: the Oracle again, on the same car with its bid taken out of the profile
        bidless = None
        if ignored or live.get("decision_use") == "final_price":
            try:
                prof = deepcopy(oresolve.profile(vin))
                prof.fields.pop("current_bid", None)
                px = oprices.section(prof, repair, {"mileage_km": None, "year": None})
                alt, _m = oapi._answer(prof, px, "en")
                alt["prices"] = px
                bidless = json.loads(json.dumps(alt, default=str))
            except Exception:  # noqa: BLE001
                bidless = None
        for path, x, y in diffs:
            member = path.split("/")[1].split("[")[0]
            eq = False
            if bidless is not None:
                prefix = f"/{member}"
                eq = not any(q == path for q, _a, _b in [(f"{prefix}{p}", u, v) for p, u, v in paths(clean(bidless.get(member)), clean(new.get(member)))])
            cls = classify(path, eq)
            leafs[cls][member] += 1
            if len(examples[cls]) < 40:
                examples[cls].append((vin, variant, path, short(x), short(y)))
            if cls == "defect":
                defects.append((vin, variant, path, short(x), short(y)))
    secs = time.time() - t0

    out = [f"compared {counts['compared']} of {len(files)} answer files in {secs:.0f} s"]
    out += [f"  {k}: {v}" for k, v in sorted(counts.items())]
    out.append("verdict.call, Oracle -> fold-in: " + ", ".join(f"{o}->{n}: {c}" for (o, n), c in sorted(pairs.items(), key=lambda kv: -kv[1])))
    out.append("verdict.headline_code, Oracle -> fold-in: " + ", ".join(f"{o}->{n}: {c}" for (o, n), c in sorted(heads.items(), key=lambda kv: -kv[1])))
    out.append("differing leaf values by class and member:")
    for cls, c in sorted(leafs.items()):
        out.append(f"  {cls}: " + ", ".join(f"{m} {n}" for m, n in sorted(c.items(), key=lambda kv: -kv[1])))
    for cls, ex in sorted(examples.items()):
        out.append(f"examples of {cls}:")
        seen = set()
        for vin, variant, path, x, y in ex:
            k = (path.split("[")[0], cls)
            if k in seen and len(seen) > 14:
                continue
            seen.add(k)
            out.append(f"    {vin[:3]}..{vin[-4:]} {variant:5} {path}: old {x}  new {y}")
    out.append(f"DEFECTS (unclassified differences): {len(defects)}")
    for vin, variant, path, x, y in defects[:80]:
        out.append(f"    {vin} {variant:5} {path}: old {x}  new {y}")
    text = "\n".join(out)
    print(text)
    if a.out:
        Path(a.out).write_text(text + "\n")
    return 1 if defects else 0


if __name__ == "__main__":
    sys.exit(main())
