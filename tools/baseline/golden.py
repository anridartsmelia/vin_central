#!/usr/bin/env python3
"""Assemble golden_camry.json from a capture directory. Runs ON THE HOST with the demand-lab venv python
(it imports demandlab.price_backtest to reproduce the price engine's own golden Camry from the package CSV).

    PYTHONDONTWRITEBYTECODE=1 ~/vin-demand-lab/backend/.venv/bin/python golden.py CAPTURE_DIR PACKAGE_DIR

It makes no HTTP request: everything live comes from the route bodies capture.sh already saved
(routes/price.json, routes/policy.json, routes/vinprice_*.json). Project values being checked:
  engine golden Camry (package CSV, as-of 2026-08-15, 180,000 km): s3 = $6,437 (6,436.63 +- 1), s2 = 6,762.3, ...
  live /api/price Camry [XV50] 2015 / 120,000: central $6,762
  resale champion blend, new champion blend_hedonic_gbm, auction champion gbm_noretail, market policy pick mixture_equal.
"""
import json
import sys
from pathlib import Path


def body(d: Path, name: str):
    p = d / "routes" / f"{name}.json"
    try:
        return json.loads(p.read_bytes())
    except Exception:
        return None


def main(cap: str, pkg: str) -> int:
    d = Path(cap)
    out = {"note": "values are as captured; ok flags compare with the project values named in docs/architecture/PLATFORM-UNIFIED.md P0.7"}
    checks = []

    def chk(name, actual, expected, tol=0.0, exact=False):
        ok = (actual == expected) if exact else (actual is not None and abs(float(actual) - float(expected)) <= tol)
        checks.append({"name": name, "actual": actual, "expected": expected, "tolerance": tol, "ok": bool(ok)})

    # 1. the price engine's own golden Camry, from the package CSV (read-only)
    from demandlab import price_backtest as pb
    from demandlab.config import GOLDEN_DIR
    spec = json.loads((Path(GOLDEN_DIR) / "price_assertions.json").read_text())
    got = pb.golden_camry(Path(pkg))
    out["engine_golden_camry"] = {"car": pb.GOLDEN_CAR, "package": str(pkg), "got": got}
    for c in spec["golden_camry"]:
        chk(f"engine.{c['name']}", got.get(c["name"]), c["expected"], c["tolerance"])
    chk("engine.s3_rounded_dollars", round(got["s3"]) if "s3" in got else None, 6437, 0.0)

    # 2. the live Lab price route for the same unit, 2015 / 120,000
    pr = body(d, "price")
    if pr:
        ch = pr.get("chain") or {}
        out["lab_price"] = {"request": {"unit": pr.get("unit"), "year": pr.get("year"), "mileage": pr.get("mileage"),
                                        "asof": pr.get("asof")},
                            "central": ch.get("central"), "lo": ch.get("lo"), "hi": ch.get("hi"), "base": ch.get("base"),
                            "base_window": ch.get("base_window")}
        chk("lab.price_central", ch.get("central"), 6762, 0.0)
    else:
        chk("lab.price_central", None, 6762, 0.0)

    # 3. champions, from the three price-by-VIN leaderboards and the meta route
    champs = {}
    for tgt, route, want in (("resale", "vinprice_leaderboard", "blend"),
                             ("new", "vinprice_leaderboard_new", "blend_hedonic_gbm"),
                             ("auction", "vinprice_leaderboard_auction", "gbm_noretail")):
        b = body(d, route) or {}
        lb = b.get("leaderboard") or []
        top = next((r["approach"] for r in lb if r.get("rank") == 1), lb[0]["approach"] if lb else None)
        champs[tgt] = {"rank1": top, "computed_at": b.get("computed_at"), "inputs": b.get("inputs")}
        chk(f"champion.{tgt}", top, want, exact=True)
    meta = body(d, "vinprice_meta") or {}
    for tgt in ("resale", "new", "auction"):
        champs[tgt]["meta_leader"] = ((meta.get("targets") or {}).get(tgt) or {}).get("leader")
    out["champions"] = champs

    # 4. the market policy pick
    pol = body(d, "policy") or {}
    pick = ((pol.get("live") or {}).get("market") or {}).get("policy_pick")
    out["market_policy"] = {"policy_pick": pick, "decided_at": pol.get("decided_at")}
    chk("policy.market_pick", pick, "mixture_equal", exact=True)

    # 5. the same Camry through the VIN estimate route (explicit as_of), recorded for later parity
    est = body(d, "vinprice_estimate") or {}
    out["vinprice_estimate_camry"] = {"as_of": est.get("as_of"), "ok": est.get("ok"),
                                      "resale": ((est.get("targets") or {}).get("resale") or {}).get("champion"),
                                      "max_bid": (est.get("max_bid") or {}).get("max_bid")}
    out["checks"] = checks
    out["all_ok"] = all(c["ok"] for c in checks)
    (d / "golden_camry.json").write_text(json.dumps(out, indent=1, default=str))
    bad = [c for c in checks if not c["ok"]]
    print(f"{len(checks) - len(bad)}/{len(checks)} golden checks ok")
    for c in bad:
        print("  FAIL", c)
    return 0 if not bad else 1


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
