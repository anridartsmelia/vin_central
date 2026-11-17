#!/usr/bin/env python3
"""Baseline tools. Standard library only. Runs ON THE HOST (never on the laptop).

  compare.py canon FILE [ROUTE_ID]      sha256 of the canonical JSON of FILE (volatile keys removed; ROUTE_ID adds its own)
  compare.py tree ROOT OUT               path, size, mtime_ns, sha256 of every file under ROOT
                                         (checkpoints/ is listed but not hashed: 4.5 GB, regenerable)
  compare.py treediff BEFORE AFTER OUT   what changed between two tree listings; exit 1 on an unknown write
  compare.py srcsum REPO OUT             sha256 of every source file of a repository mirror
  compare.py thresholds LATENCY_CSV      per probe target: the latency above which capture.sh stops
  compare.py latency LATENCY_CSV [JSON]  p50 / p95 / max per phase and target
  compare.py latcheck LATENCY_CSV        exit 1 if p95 during or after the capture is worse than before
  compare.py compare BASE_DIR NEW_DIR    the parity oracle: routes and VINs hash for hash; exit 1 on a difference
  compare.py summary DIR                 JSON summary of a capture directory

The same `compare` is the "baseline compare unchanged" check of every later phase gate:
capture again into a new directory with the same as_of, then compare it with ~/platform/baseline.
"""
from __future__ import annotations

import csv
import fnmatch
import hashlib
import json
import math
import os
import sys
from collections import defaultdict
from pathlib import Path

# Keys whose value is a wall-clock measurement or says where a cache was served from. They differ between
# two identical requests by construction, so they are removed before the canonical hash. The raw hash is
# kept beside it. Nothing else is ignored: a new volatile key found by a second capture must be added HERE,
# with its reason, so the exception is reviewed.
VOLATILE = {
    "timing_s": "seconds each price target took in this request",
    "fit_s": "seconds a fit took (0.0 when served from memory)",
    "cache": "whether a fit came from memory or disk in this process",
    "warming": "a background warm-up was running when asked",
}

# Keys that are volatile on SPECIFIC routes only (route id -> {key: reason}). Kept out of VOLATILE on purpose: on the vinprice routes
# the same key is stable and a change there would be a real difference. Found review: a capture taken 2 h 15 min
# after the baseline differed on exactly these three routes and on no other key.
ROUTE_VOLATILE = {
    "models_card": {"computed_at": "when the model-card cache was last recomputed in the live process; moves after a cache refresh, not with the data"},
    "models_card_grid": {"computed_at": "when the model-card cache was last recomputed in the live process; moves after a cache refresh, not with the data"},
    "models_cards": {"computed_at": "when the model-card cache was last recomputed in the live process; moves after a cache refresh, not with the data"},
}

# Writes to the live data tree that the plan names (section 9, P0.7 "Honest side effects"). The pre-warm
# step causes them; a later capture should cause none. Anything else is reported as UNEXPECTED.
KNOWN_WRITES = [
    ("*/backtest/price_grid.json", "/api/models/{id}: the price-grid board is computed once by a thread"),
    ("*/backtest/outcomes_*.json", "/api/ai/evidence: outcomes document is cached on first use"),
    ("*/results/models/*", "a fit cached on first use (cold fit started by a request)"),
]

HEAVY_DIRS = ("checkpoints",)


def sha_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def strip(o, extra=()):
    if isinstance(o, dict):
        return {k: strip(v, extra) for k, v in o.items() if k not in VOLATILE and k not in extra}
    if isinstance(o, list):
        return [strip(v, extra) for v in o]
    return o


def canon_bytes(raw: bytes, route: str | None = None) -> bytes:
    try:
        o = json.loads(raw)
    except Exception:
        return raw
    extra = tuple(ROUTE_VOLATILE.get(route or "", {}))
    return json.dumps(strip(o, extra), sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def canon_sha(path: str | Path, route: str | None = None) -> str:
    return sha_bytes(canon_bytes(Path(path).read_bytes(), route))


def sha_file(path: str, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


# ------------------------------------------------------------------ trees
def cmd_tree(root: str, out: str) -> int:
    rows = []
    root = os.path.abspath(root)
    for dp, dns, fns in os.walk(root, followlinks=False):
        dns.sort()
        for fn in sorted(fns):
            p = os.path.join(dp, fn)
            rel = os.path.relpath(p, root)
            try:
                st = os.lstat(p)
            except OSError:
                continue
            if not os.path.isfile(p) or os.path.islink(p):
                rows.append((rel, st.st_size, st.st_mtime_ns, "link"))
                continue
            heavy = rel.split(os.sep, 1)[0] in HEAVY_DIRS
            try:
                digest = "-" if heavy else sha_file(p)
            except OSError:
                digest = "unreadable"
            rows.append((rel, st.st_size, st.st_mtime_ns, digest))
    rows.sort()
    with open(out, "w") as f:
        for r in rows:
            f.write(f"{r[0]}\t{r[1]}\t{r[2]}\t{r[3]}\n")
    print(f"{len(rows)} files, {sum(r[1] for r in rows)/1e9:.2f} GB listed in {out}")
    return 0


def read_tree(path: str) -> dict:
    d = {}
    for line in open(path):
        p = line.rstrip("\n").split("\t")
        if len(p) == 4:
            d[p[0]] = (int(p[1]), int(p[2]), p[3])
    return d


def known_reason(rel: str):
    for pat, why in KNOWN_WRITES:
        if fnmatch.fnmatch("/" + rel, pat) or fnmatch.fnmatch(rel, pat.lstrip("*/")):
            return why
    return None


def cmd_treediff(before: str, after: str, out: str) -> int:
    a, b = read_tree(before), read_tree(after)
    lines, unexpected = [], 0
    for rel in sorted(set(a) | set(b)):
        if rel not in b:
            kind = "DELETED"
        elif rel not in a:
            kind = "ADDED"
        elif a[rel][2] != b[rel][2] or a[rel][0] != b[rel][0]:
            kind = "CHANGED"
        elif a[rel][1] != b[rel][1]:
            kind = "TOUCHED"          # mtime moved, content identical
        else:
            continue
        why = known_reason(rel)
        tag = "known" if why else "UNEXPECTED"
        unexpected += (not why)
        size = (b.get(rel) or a.get(rel))[0]
        lines.append(f"{kind}\t{tag}\t{rel}\t{size}\t{why or ''}")
    with open(out, "w") as f:
        f.write(f"# {len(a)} files before, {len(b)} after; {len(lines)} differences, {unexpected} not in the plan's list of known writes\n")
        for ln in lines:
            f.write(ln + "\n")
    print(f"{len(lines)} differences, {unexpected} unexpected; see {out}")
    return 1 if unexpected else 0


def cmd_srcsum(repo: str, out: str) -> int:
    skip = {"node_modules", ".venv", "venv", "dist", "build", "data", ".git", "__pycache__", "storage",
            ".pw-profile", "scraper-profiles", "coverage", ".next", "logs", "checkpoints"}
    repo = os.path.abspath(repo)
    n = 0
    with open(out, "w") as f:
        for dp, dns, fns in os.walk(repo):
            dns[:] = sorted(d for d in dns if d not in skip and not d.startswith(".pw-profile"))
            for fn in sorted(fns):
                if fn.startswith(".env"):
                    continue                 # never read a secrets file
                p = os.path.join(dp, fn)
                try:
                    if os.path.islink(p) or os.path.getsize(p) > 2_000_000:
                        continue
                    f.write(f"{sha_file(p)}  {os.path.relpath(p, repo)}\n")
                    n += 1
                except OSError:
                    pass
    print(f"{n} files hashed under {repo}")
    return 0


# ---------------------------------------------------------------- latency
def pct(vals, q):
    if not vals:
        return None
    s = sorted(vals)
    return s[max(0, math.ceil(q * len(s)) - 1)]


def read_latency(path: str):
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def probe_stats(rows):
    g = defaultdict(list)
    for r in rows:
        if r["kind"] == "probe" and r["http"].startswith("2") or (r["kind"] == "probe" and r["http"] == "404"):
            g[(r["phase"], r["id"])].append(float(r["total_ms"]))
    return g


def cmd_thresholds(path: str) -> int:
    g = probe_stats(read_latency(path))
    ids = sorted({i for (ph, i) in g if ph == "pre"})
    for i in ids:
        p95 = pct(g[("pre", i)], 0.95)
        print(f"{i}\t{max(250.0, 5 * p95):.1f}")
    return 0


def cmd_latency(path: str, out: str | None) -> int:
    rows = read_latency(path)
    res = {}
    g = probe_stats(rows)
    for (ph, i), v in sorted(g.items()):
        res[f"probe:{ph}:{i}"] = {"n": len(v), "p50_ms": pct(v, .5), "p95_ms": pct(v, .95), "max_ms": max(v)}
    rt = defaultdict(list)
    for r in rows:
        if r["kind"] in ("route", "vin"):
            rt[r["kind"]].append(float(r["total_ms"]))
    for k, v in rt.items():
        res[f"{k}:all"] = {"n": len(v), "p50_ms": pct(v, .5), "p95_ms": pct(v, .95), "max_ms": max(v)}
    print(json.dumps(res, indent=1))
    if out:
        Path(out).write_text(json.dumps(res, indent=1))
    return 0


def cmd_latcheck(path: str) -> int:
    g = probe_stats(read_latency(path))
    bad = 0
    for i in sorted({i for (ph, i) in g if ph == "pre"}):
        pre = pct(g[("pre", i)], .95)
        for ph in ("during", "post"):
            v = g.get((ph, i))
            if not v:
                continue
            p = pct(v, .95)
            lim = max(1.25 * pre, pre + 20.0)
            ok = p <= lim
            bad += (not ok)
            print(f"{'ok' if ok else 'DEGRADED':9s} {i:14s} {ph:7s} p95 {p:8.1f} ms  (pre {pre:.1f} ms, limit {lim:.1f} ms, n={len(v)})")
    return 1 if bad else 0


# ---------------------------------------------------------------- compare
def read_index(d: Path, name: str) -> dict:
    p = d / name
    out = {}
    if p.exists():
        for ln in p.read_text().splitlines():
            if ln.startswith("#") or not ln.strip():
                continue
            c = ln.split("\t")
            while len(c) < 9:
                c.append("")
            out[c[0]] = dict(id=c[0], det=c[1], cls=c[2], http=c[3], bytes=c[4], raw=c[5], canon=c[6], ms=c[7], path=c[8])
    return out


def diff_paths(a, b, p="", out=None, limit=12, extra=()):
    out = [] if out is None else out
    if len(out) >= limit:
        return out
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            if k in VOLATILE or k in extra:
                continue
            if k not in a:
                out.append(f"{p}/{k}: only in new")
            elif k not in b:
                out.append(f"{p}/{k}: only in base")
            else:
                diff_paths(a[k], b[k], f"{p}/{k}", out, limit, extra)
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            out.append(f"{p}: list length {len(a)} -> {len(b)}")
        for i, (x, y) in enumerate(zip(a, b)):
            diff_paths(x, y, f"{p}[{i}]", out, limit, extra)
    elif a != b:
        out.append(f"{p}: {json.dumps(a)[:60]} -> {json.dumps(b)[:60]}")
    return out


def load_body(d: Path, sub: str, id_: str):
    try:
        return json.loads((d / sub / f"{id_}.json").read_bytes())
    except Exception:
        return None


def canon_of(d: Path, sub: str, row: dict, route: str | None) -> str:
    """Canonical hash recomputed from the stored body with the CURRENT volatile rules (so a rule added after a capture applies to it
    too); the hash recorded in the index is the fallback when the body file is missing."""
    p = d / sub / f"{row['id']}.json"
    try:
        return canon_sha(p, route)
    except OSError:
        return row["canon"]


def cmd_compare(base: str, new: str) -> int:
    A, B = Path(base), Path(new)
    fail = 0
    notes = []
    for label, idx, sub in (("routes", "routes/_index.tsv", "routes"), ("vins", "vins100/_index.tsv", "vins100")):
        ia, ib = read_index(A, idx), read_index(B, idx)
        common = sorted(set(ia) & set(ib))
        is_route = label == "routes"
        ca = {k: canon_of(A, sub, ia[k], k if is_route else None) for k in common}
        cb = {k: canon_of(B, sub, ib[k], k if is_route else None) for k in common}
        same = sum(1 for k in common if ca[k] == cb[k] and ia[k]["http"] == ib[k]["http"])
        rawsame = sum(1 for k in common if ia[k]["raw"] == ib[k]["raw"])
        print(f"== {label}: {len(common)} compared ({len(ia)} in base, {len(ib)} in new); "
              f"canonical hash identical {same}, raw bytes identical {rawsame}")
        missing = sorted(set(ia) - set(ib))
        # A smaller second capture (the VIN set is sampled with --vin-step) is a SUBSET, not a difference: say so once.
        subset = (not is_route) and ib and set(ib) <= set(ia)
        if subset:
            print(f"   subset capture: {len(ib)} of the base's {len(ia)} VINs were captured again; the other {len(missing)} are not part of "
                  f"this comparison (not a difference, not checked)")
            notes.append(f"vins: subset {len(ib)} of {len(ia)}")
        else:
            for k in missing:
                print(f"   only in base: {k}")
        for k in sorted(set(ib) - set(ia)):
            print(f"   only in new : {k}")
        for k in common:
            a, b = ia[k], ib[k]
            if a["http"] == b["http"] and ca[k] == cb[k]:
                continue
            det = a["det"] != "no"
            note = "DETERMINISTIC ROUTE DIFFERS" if det else "declared non-deterministic"
            fail += det
            print(f"   {k}: http {a['http']} -> {b['http']}  [{note}]")
            ba, bb = load_body(A, sub, k), load_body(B, sub, k)
            if ba is not None and bb is not None:
                for ln in diff_paths(ba, bb, extra=tuple(ROUTE_VOLATILE.get(k, {}) if is_route else {})):
                    print(f"        {ln}")
    print("RESULT:", ("UNCHANGED" if not fail else f"{fail} difference(s)") + (f" ({'; '.join(notes)})" if notes else ""))
    return 1 if fail else 0


def cmd_summary(d: str) -> int:
    D = Path(d)
    out = {"dir": str(D)}
    for label, idx in (("routes", "routes/_index.tsv"), ("vins", "vins100/_index.tsv")):
        ix = read_index(D, idx)
        codes = defaultdict(int)
        for v in ix.values():
            codes[v["http"]] += 1
        out[label] = {"n": len(ix), "http": dict(sorted(codes.items()))}
    for name in ("as_of.json", "golden_camry.json"):
        p = D / name
        if p.exists():
            try:
                j = json.loads(p.read_text())
                out[name] = j if name == "as_of.json" else {"all_ok": j.get("all_ok")}
            except Exception:
                out[name] = "unreadable"
    out["stopped"] = (D / "STOPPED").read_text().strip() if (D / "STOPPED").exists() else None
    print(json.dumps(out, indent=1))
    return 0


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    c, a = argv[1], argv[2:]
    try:
        if c == "canon":
            print(canon_sha(a[0], a[1] if len(a) > 1 else None)); return 0
        if c == "tree":
            return cmd_tree(a[0], a[1])
        if c == "treediff":
            return cmd_treediff(a[0], a[1], a[2])
        if c == "srcsum":
            return cmd_srcsum(a[0], a[1])
        if c == "thresholds":
            return cmd_thresholds(a[0])
        if c == "latency":
            return cmd_latency(a[0], a[1] if len(a) > 1 else None)
        if c == "latcheck":
            return cmd_latcheck(a[0])
        if c == "compare":
            return cmd_compare(a[0], a[1])
        if c == "summary":
            return cmd_summary(a[0])
    except IndexError:
        print(__doc__)
        return 2
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
