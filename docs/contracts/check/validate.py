#!/usr/bin/env python3
"""Checks for docs/contracts (work package P1.5).  RUN ONLY ON THE HOST, never on the laptop.

    ~/platform/scratch/venv-contracts/bin/python docs/contracts/check/validate.py            # all checks
    ~/platform/scratch/venv-contracts/bin/python docs/contracts/check/validate.py --emit-matrix   # print the generated access matrix

What it proves (each is a numbered section in the output):
  1  every JSON Schema is itself a valid draft 2020-12 schema
  2  every sample validates (or, for 'invalid' samples, fails) against its schema, plus the
     semantic rules JSON Schema cannot say (exp = iat + 60, headroom arithmetic, bid-age rules ...)
  3  route-policy.json validates against its schema and its own consistency rules
  4  the 31 legacy Demand Lab routes are all accounted for (exposed or listed as not exposed)
  5  openapi/m.yaml is a valid OpenAPI 3.1 document and lists exactly the gateway routes
  6  the generated section of access-matrix.md equals what route-policy.json produces
  7  no secret VALUE appears in any contract document (key names only)
  8  docs/ka-terms-binding.md repeats the Georgian of docs/ka-terms-review.md T1..T40 exactly
  9  optional: payloads captured by P0.7 under --baseline, through check/baseline-map.json

Exit code 0 only when every check passes.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import re
import sys
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                      # docs/contracts
REPO = ROOT.parent.parent               # repository root (or the scratch copy of it)
SCHEMAS = ROOT / "schemas"

ROLE_SCOPES = {
    "expert": {"models:read", "vin:read"},
    "admin": {"models:read", "vin:read", "ops:read"},
    "superadmin": {"models:read", "vin:read", "ops:read", "ops:run"},
}
ROLE_SET_MIN_ROLE = {"all": "expert", "admin_up": "admin", "superadmin": "superadmin"}
SCOPE_MIN_ROLE = {"models:read": "expert", "vin:read": "expert", "ops:read": "admin", "ops:run": "superadmin"}
ROLE_RANK = {"expert": 0, "admin": 1, "superadmin": 2}
TIGHTEN_RANK = {"public": -1, "service": -1, "new": -2, "internal": 9, "all": 0, "by_kind": 1, "admin_up": 2, "superadmin": 3}

# The 31 routes of vin-demand-lab/backend/demandlab/api.py as read on 2026-10-20.
LAB_31 = [
    "/api/meta", "/api/models", "/api/models/{card_id}", "/api/glossary", "/api/series", "/api/replay",
    "/api/ai/evidence", "/api/leaderboard", "/api/horizon", "/api/regime", "/api/targets", "/api/price/units",
    "/api/price", "/api/explain", "/api/duration", "/api/maxbid", "/api/analyst/break", "/api/narrate",
    "/api/gauge", "/api/pressure", "/api/events", "/api/emerging", "/api/emerging/matrix", "/api/forward",
    "/api/policy", "/api/pricetime", "/api/health", "/api/vinprice", "/api/vinprice/estimate",
    "/api/vinprice/leaderboard", "/api/vinprice/meta",
]

failures: list[str] = []
passes = 0


def ok(msg: str) -> None:
    global passes
    passes += 1
    print(f"  ok   {msg}")


def bad(msg: str) -> None:
    failures.append(msg)
    print(f"  FAIL {msg}")


def load_json(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


# ------------------------------------------------------------------ schemas
def build_registry() -> tuple[Registry, dict[str, dict]]:
    reg = Registry()
    by_name: dict[str, dict] = {}
    for p in sorted(SCHEMAS.glob("*.schema.json")):
        doc = load_json(p)
        name = p.name[: -len(".schema.json")]
        by_name[name] = doc
        reg = reg.with_resource(doc["$id"], Resource.from_contents(doc, default_specification=DRAFT202012))
    return reg, by_name


def validator_for(reg: Registry, schema: dict) -> Draft202012Validator:
    return Draft202012Validator(schema, registry=reg)


def schema_errors(reg, by_name, name: str, instance) -> list[str]:
    v = validator_for(reg, by_name[name])
    return sorted(f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message[:140]}" for e in v.iter_errors(instance))


# ------------------------------------------------------------------ semantic rules (JSON Schema cannot say these)
def rule_assertion(doc: dict) -> list[str]:
    e: list[str] = []
    c, h = doc["claims"], doc["header"]
    if c["exp"] - c["iat"] != 60:
        e.append(f"exp - iat must be 60, is {c['exp'] - c['iat']}")
    if c["kid"] != h["kid"]:
        e.append("claims.kid must equal header.kid")
    if set(c["scopes"]) != ROLE_SCOPES[c["role"]]:
        e.append(f"scopes {sorted(c['scopes'])} are not exactly the scope set of role {c['role']}")
    return e


def rule_verdict(v: dict) -> list[str]:
    e: list[str] = []
    mb, cb, hr = v["max_bid"], v["current_bid"], v["headroom"]
    if cb is not None and mb is not None and hr != mb - cb:
        e.append(f"headroom {hr} != max_bid {mb} - current_bid {cb}")
    if cb is None and hr is not None:
        e.append("headroom must be null when current_bid is null")
    hv = v["headline_vars"]
    if v["headline_code"] in ("bid_up_to", "bid_above_current", "stop_at_limit", "walk_away"):
        if (hv.get("max"), hv.get("current"), hv.get("room")) != (mb, cb, hr):
            e.append("headline_vars (max, current, room) must equal (max_bid, current_bid, headroom)")
    lb = v["live_bid"]
    limit = lb["max_age_h"] * 3600
    if lb["age_state"] == "fresh" and not (lb["age_s"] is not None and lb["age_s"] <= limit):
        e.append("age_state fresh needs age_s <= max_age_h * 3600")
    if lb["age_state"] == "stale" and not ((lb["age_s"] is not None and lb["age_s"] > limit) or lb["auction_state"] in ("today", "past")):
        e.append("age_state stale needs age_s > max_age_h * 3600, or an auction day that has begun")
    if lb["decision_use"] == "used" and cb != lb["amount_seen_usd"]:
        e.append("a used bid must equal amount_seen_usd")
    codes = {r["code"] for r in v["risks"]}
    if lb["decision_use"] == "ignored_stale" and "bid_stale" not in codes:
        e.append("an ignored stale bid must come with a bid_stale risk")
    if lb["decision_use"] == "ignored_unknown_age" and "bid_age_unknown" not in codes:
        e.append("an ignored bid of unknown age must come with a bid_age_unknown risk")
    if set(v["validation"]["rests_on"]) - {"resale"}:
        e.append("the verdict headline rests on the resale champion only; the auction and new targets belong in deal_validation")
    return e


def rule_max_bid(m: dict) -> list[str]:
    e: list[str] = []
    if set(m["validation"]["rests_on"]) - {"resale"}:
        e.append("the headline max bid is built from the resale champion, landed cost and policy only (demandlab vinprice estimate._max_bid): rests_on is resale; auction and new belong in deal_validation")
    ref = m["reference"]
    if ref["issued"] is False and (ref.get("max_bid") is not None or ref.get("delta_pct") is not None):
        e.append("an engine that did not issue a number has no max_bid and no delta_pct")
    if ref["issued"] and m["max_bid"] is not None and ref.get("max_bid") not in (None, 0) and ref.get("delta_pct") is not None:
        want = round((m["max_bid"] - ref["max_bid"]) / ref["max_bid"] * 100, 1)
        if abs(want - ref["delta_pct"]) > 0.051:
            e.append(f"delta_pct {ref['delta_pct']} != computed {want}")
    return e


def rule_vin_answer(a: dict) -> list[str]:
    e = rule_verdict(a["verdict"])
    mb = a["max_bid"]
    dv = a.get("deal_validation")
    if "prices" in a and dv is None:
        e.append("an answer that carries prices must carry deal_validation (the deal rests on the auction target)")
    if dv is not None and not set(a["verdict"]["validation"]["rests_on"]) <= set(dv["rests_on"]):
        e.append("deal_validation.rests_on must include everything the verdict rests on")
    if mb["ok"]:
        e += rule_max_bid(mb["data"])
        if a["verdict"]["max_bid"] is not None and a["verdict"]["max_bid"] != mb["data"]["max_bid"]:
            e.append("verdict.max_bid must be the same number as max_bid.data.max_bid (one function)")
        if a["verdict"]["validation"] != mb["data"]["validation"]:
            e.append("verdict.validation must equal max_bid.data.validation")
    if a.get("asof") and a["asof"] != a["meta"]["data_as_of"]:
        e.append("legacy asof must equal meta.data_as_of")
    if a.get("snapshot") and a["snapshot"] != a["meta"]["snapshot"]:
        e.append("legacy snapshot must equal meta.snapshot")
    if a["verdict"]["snapshot"] and a["verdict"]["snapshot"] != a["meta"]["snapshot"]:
        e.append("verdict.snapshot must equal meta.snapshot")
    return e


RULES = {"assertion": rule_assertion, "verdict": rule_verdict, "max-bid": rule_max_bid, "vin-answer": rule_vin_answer}


# ------------------------------------------------------------------ 1, 2
def check_schemas_and_samples(reg, by_name) -> None:
    print("1. schemas")
    for name, doc in by_name.items():
        try:
            Draft202012Validator.check_schema(doc)
            ok(f"schema {name} is a valid draft 2020-12 schema")
        except Exception as ex:  # noqa: BLE001
            bad(f"schema {name}: {ex}")
    print("2. samples")
    man = load_json(ROOT / "samples" / "manifest.json")
    seen = set()
    n_valid = n_invalid = 0
    for s in man["samples"]:
        p = ROOT / "samples" / s["file"]
        seen.add(s["file"])
        if not p.exists():
            bad(f"sample {s['file']} listed but missing")
            continue
        inst = load_json(p)
        errs = schema_errors(reg, by_name, s["schema"], inst)
        sem: list[str] = []
        if not errs and s.get("rule"):
            sem = RULES[s["rule"]](inst)
        if s["expect"] == "valid":
            n_valid += 1
            if errs or sem:
                bad(f"{s['file']} should be valid against {s['schema']}: {(errs + sem)[:3]}")
            else:
                ok(f"{s['file']} valid against {s['schema']}")
        else:
            n_invalid += 1
            if errs or sem:
                ok(f"{s['file']} rejected as intended ({s['why']})")
            else:
                bad(f"{s['file']} should be REJECTED ({s['why']}) but passed")
    on_disk = {str(p.relative_to(ROOT / "samples")) for d in ("valid", "invalid") for p in (ROOT / "samples" / d).glob("*.json")}
    for extra in sorted(on_disk - seen):
        bad(f"sample {extra} exists but is not in samples/manifest.json")
    print(f"   {n_valid} valid and {n_invalid} invalid samples checked")


# ------------------------------------------------------------------ 3, 4
def check_route_policy(reg, by_name) -> dict:
    print("3. route-policy.json")
    pol = load_json(ROOT / "route-policy.json")
    errs = schema_errors(reg, by_name, "route-policy", pol)
    if errs:
        for x in errs[:10]:
            bad(f"route-policy.json: {x}")
        return pol
    ok("route-policy.json validates against route-policy.schema.json")
    gw = pol["gateway"]
    ids = [r["id"] for r in gw]
    if len(ids) != len(set(ids)):
        bad("gateway route ids are not unique")
    else:
        ok(f"{len(gw)} gateway routes, ids unique")
    keys = [(r["method"], r["path"]) for r in gw]
    if len(keys) != len(set(keys)):
        bad("duplicate (method, path) in gateway")
    nids = [r["id"] for r in pol["native"]]
    if len(nids) != len(set(nids)):
        bad("native route ids are not unique")
    else:
        ok(f"{len(pol['native'])} native routes, ids unique")
    nkeys = [(r["method"], r["path"]) for r in pol["native"]]
    if len(nkeys) != len(set(nkeys)):
        bad("duplicate (method, path) in native")
    gset = set(keys)
    for ne in pol["not_exposed"]:
        if (ne["method"], ne["path"]) in gset:
            bad(f"{ne['path']} is both exposed and listed as not exposed")
    bad_scope = [r["id"] for r in gw if ROLE_RANK[SCOPE_MIN_ROLE[r["scope"]]] != ROLE_RANK[ROLE_SET_MIN_ROLE[r["roles"]]]]
    if bad_scope:
        bad(f"scope does not match roles for {bad_scope}")
    else:
        ok("every route's scope is the one its role set can hold (models:read/vin:read=all, ops:read=admin_up, ops:run=superadmin)")
    for r in gw:
        if r["audit"] == "vin":
            p = r["audit_param"]
            if "{" + p + "}" not in r["path"] and r["method"] == "GET" and p != "vin":
                bad(f"{r['id']}: audit_param {p} is neither a path parameter nor vin")
        if r.get("returns_202") and not (r["compute"] in ("precomputed", "per_car") or r["class"] == "ops"):
            bad(f"{r['id']}: returns_202 on a route that is neither precomputed, per_car nor ops")
        if r["compute"] == "per_car" and r["class"] != "heavy":
            bad(f"{r['id']}: per_car work must be class heavy")
        if r["answer"] == "number" and r["class"] == "ops" and r["method"] == "GET" and not r["id"].startswith("ops."):
            bad(f"{r['id']}: unexpected ops class on a number route")
    for r in gw:
        if r["method"] != "GET" and r["roles"] == "all":
            bad(f"{r['id']}: a state-changing /m route open to every role")
    if not any(f["id"] == "ops.enqueue" and f["roles"] == "superadmin" for f in gw):
        bad("ops.enqueue must be superadmin")
    spend_native = [r["id"] for r in pol["native"] if r.get("spend")]
    ok(f"routes that can spend money: {', '.join(spend_native)}")
    tight = [r["id"] for r in pol["native"] if TIGHTEN_RANK.get(r["target"], 0) > TIGHTEN_RANK.get(r["today"], 0) and r["today"] not in ("new", "service", "public")]
    ok(f"{len(tight)} native routes tighten their role set compared with today's code: {', '.join(tight)}")
    check_lab(pol)
    return pol


def check_lab(pol: dict) -> None:
    print("4. the 31 Demand Lab routes")
    exposed = {r["legacy"] for r in pol["gateway"] if r["id"].startswith("lab.")}
    denied = {r["legacy"] for r in pol["not_exposed"] if r["path"].startswith("/m/lab/")}
    allv = exposed | denied
    missing = [x for x in LAB_31 if x not in allv]
    extra = sorted(allv - set(LAB_31))
    if missing or extra:
        bad(f"lab routes mismatch: missing {missing}, unknown {extra}")
    elif exposed & denied:
        bad(f"lab routes both exposed and denied: {sorted(exposed & denied)}")
    else:
        ok(f"31 = {len(exposed)} exposed under /m/lab + {len(denied)} not exposed (cards and glossary served by /m/models and /m/glossary, two language-model routes denied)")


# ------------------------------------------------------------------ 5
def check_openapi(pol: dict) -> None:
    print("5. openapi/m.yaml")
    p = ROOT / "openapi" / "m.yaml"
    try:
        from openapi_spec_validator import validate
        spec = yaml.safe_load(p.read_text(encoding="utf-8"))
        validate(spec, base_uri=p.resolve().as_uri())
        ok("openapi/m.yaml is a valid OpenAPI 3.1 document (external schema refs resolved)")
    except Exception as ex:  # noqa: BLE001
        bad(f"openapi/m.yaml does not validate: {type(ex).__name__}: {str(ex)[:300]}")
        return
    ops = {}
    for path, item in spec["paths"].items():
        for method, op in item.items():
            if method in ("get", "post", "put", "patch", "delete"):
                ops[op["operationId"]] = (method.upper(), path)
    want = {r["id"]: (r["method"], r["path"]) for r in pol["gateway"]}
    if ops != want:
        for k in sorted(set(ops) | set(want)):
            if ops.get(k) != want.get(k):
                bad(f"openapi vs route-policy differ at {k}: openapi {ops.get(k)} policy {want.get(k)}")
    else:
        ok(f"openapi lists exactly the {len(want)} gateway routes of route-policy.json, same ids, methods and paths")
    for path, item in spec["paths"].items():
        for method, op in item.items():
            if method in ("get", "post"):
                codes = set(op["responses"])
                need = {"401", "403", "429", "502", "503"}
                if not need <= codes:
                    bad(f"{op['operationId']}: responses lack {sorted(need - codes)}")
    r202 = {r["id"] for r in pol["gateway"] if r.get("returns_202")}
    spec_202 = {op["operationId"] for item in spec["paths"].values() for m, op in item.items() if m in ("get", "post") and "202" in op["responses"]}
    if r202 != spec_202:
        bad(f"202 mismatch: policy {sorted(r202 - spec_202)} missing in openapi, openapi {sorted(spec_202 - r202)} not in policy")
    else:
        ok(f"the {len(r202)} routes that may answer 202 agree between policy and openapi")


# ------------------------------------------------------------------ 6
SET_LABEL = {
    "all": "all roles", "admin_up": "admin and above", "superadmin": "superadmin only", "public": "public",
    "service": "service token", "by_kind": "price jobs: all roles; other kinds: admin and above, or the requester", "internal": "internal port only", "new": "(new)",
}


def matrix_text(pol: dict) -> str:
    sets = pol["role_sets"]
    out: list[str] = []
    out.append("#### Gateway routes (under /api, forwarded to Python)")
    out.append("")
    out.append("| Route | Method and path | Expert | Admin | Superadmin | Class | Compute | Audit |")
    out.append("| --- | --- | --- | --- | --- | --- | --- | --- |")
    for r in pol["gateway"]:
        rs = set(sets[r["roles"]])
        yn = lambda role: "yes" if role in rs else "-"  # noqa: E731
        out.append(f"| {r['id']} | {r['method']} /api{r['path']} | {yn('expert')} | {yn('admin')} | {yn('superadmin')} | {r['class']} | {r['compute']} | {r['audit']} |")
    out.append("")
    out.append("#### Not exposed at the gateway")
    out.append("")
    out.append("| Method and path | Why |")
    out.append("| --- | --- |")
    for r in pol["not_exposed"]:
        out.append(f"| {r['method']} {r['path']} | {r['reason']} |")
    out.append("")
    out.append("#### Nest's own routes (under /api)")
    out.append("")
    out.append("| Route | Method and path | Today | Target | Change | Audit | Spends money |")
    out.append("| --- | --- | --- | --- | --- | --- | --- |")
    for r in pol["native"]:
        change = ""
        if r["today"] == "new":
            change = "new"
        elif r["today"] not in ("service", "public") and TIGHTEN_RANK.get(r["target"], 0) > TIGHTEN_RANK.get(r["today"], 0):
            change = "TIGHTENS"
        elif r["today"] == "service" and r["target"] == "service":
            change = "scoped token"
        tgt = SET_LABEL[r["target"]]
        if r["target"] == "service":
            tgt += f" ({r['service_scope']})"
        out.append(f"| {r['id']} | {r['method']} /api{r['path']} | {SET_LABEL[r['today']]} | {tgt} | {change} | {r['audit']} | {'yes' if r.get('spend') else '-'} |")
    return "\n".join(out) + "\n"


def check_matrix(pol: dict) -> None:
    print("6. access-matrix.md")
    p = ROOT / "access-matrix.md"
    if not p.exists():
        bad("access-matrix.md is missing")
        return
    txt = p.read_text(encoding="utf-8")
    m = re.search(r"<!-- BEGIN GENERATED[^>]*-->\n(.*?)<!-- END GENERATED -->", txt, re.S)
    if not m:
        bad("access-matrix.md has no BEGIN GENERATED / END GENERATED markers")
        return
    have = "\n".join(l.rstrip() for l in m.group(1).strip().splitlines())
    want = "\n".join(l.rstrip() for l in matrix_text(pol).strip().splitlines())
    if have != want:
        bad("the generated section of access-matrix.md differs from route-policy.json; regenerate with --emit-matrix")
    else:
        ok("the generated section of access-matrix.md equals what route-policy.json produces")


# ------------------------------------------------------------------ 7
SECRET_PATTERNS = [
    (re.compile(r"[A-Fa-f0-9]{32,}"), "a hex string of 32 or more characters"),
    (re.compile(r"(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/]{40,}={0,2}(?![A-Za-z0-9+/_-])"), "a base64-looking string of 40 or more characters"),
    (re.compile(r"-----BEGIN [A-Z ]*(PRIVATE KEY|PUBLIC KEY)-----"), "a PEM block"),
    (re.compile(r"[a-z]+://[^\s/:@]+:[^\s/@]+@"), "a URL with a password"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"), "a JWT"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}"), "an API key"),
]


def check_no_values() -> None:
    print("7. no secret values in the contract documents")
    files = [p for p in ROOT.rglob("*") if p.is_file() and p.suffix in (".md", ".json", ".yaml", ".py")]
    files += [REPO / "deploy" / "CONFIG.md", REPO / "docs" / "ka-terms-binding.md"]
    hits = 0
    for p in files:
        if not p.exists():
            continue
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            if "SECRET-SCAN-IGNORE" in line:
                continue
            line = re.sub(r"\"#/[^\"]*\"", "\"\"", line)   # a JSON pointer such as "#/components/parameters/Name" is a reference, never a value
            for rx, what in SECRET_PATTERNS:
                if rx.search(line):
                    hits += 1
                    bad(f"{p.relative_to(REPO)}:{i} looks like it holds {what}")
    if not hits:
        ok(f"scanned {len([p for p in files if p.exists()])} files: no hex, base64, PEM, JWT, key or password-URL value found")
    cfg = REPO / "deploy" / "CONFIG.md"
    if cfg.exists():
        t = cfg.read_text(encoding="utf-8")
        assign = re.findall(r"^\s*([A-Z][A-Z0-9_]+)=(\S+)", t, re.M)
        real = [(k, v) for k, v in assign if not re.fullmatch(r"<[^>]+>|\(blank\)|\$\{[A-Z_]+\}|true|false|[0-9]+|[a-z_]+", v)]
        if real:
            bad(f"deploy/CONFIG.md has KEY=value lines that are not placeholders: {[k for k, _ in real]}")
        else:
            ok(f"deploy/CONFIG.md has {len(assign)} KEY=value lines, all placeholders or non-secret literals")
        names = set(re.findall(r"`([A-Z][A-Z0-9_]{2,})`", t))
        for must in ("ASSERTION_PRIVATE_KEY", "ASSERTION_KID", "PYTHON_TRUSTED_KEYS", "COOKIE_NAME", "SERVICE_TOKEN", "DATABASE_URL_MODELS", "DATABASE_URL_BATCH", "DATA_ROOT", "JWT_SECRET", "BID_MAX_AGE_HOURS"):
            if must not in names:
                bad(f"deploy/CONFIG.md does not list {must}")
        for env in ("vc_session", "vc_session_stage"):
            if env not in t:
                bad(f"deploy/CONFIG.md does not name cookie {env}")
    else:
        bad("deploy/CONFIG.md is missing")


# ------------------------------------------------------------------ 8
def check_ka(review_path: Path | None) -> None:
    print("8. ka-terms-binding.md against ka-terms-review.md")
    bp = REPO / "docs" / "ka-terms-binding.md"
    if not bp.exists():
        bad("docs/ka-terms-binding.md is missing")
        return
    if review_path is None or not review_path.exists():
        bad(f"ka-terms-review.md not found at {review_path}; pass --ka-review")
        return
    rev = {}
    for line in review_path.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\|\s*(T\d+)\s*\|(.*)$", line)
        if m:
            cols = [c.strip() for c in m.group(2).split("|")]
            rev[m.group(1)] = cols[2]          # concept | English | Georgian (chosen) | ...
    mine = {}
    for line in bp.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\|\s*(T\d+)\s*\|(.*)$", line)
        if m:
            cols = [c.strip() for c in m.group(2).split("|")]
            mine[m.group(1)] = cols[1]         # English | Georgian | ...
    if set(mine) != set(rev):
        bad(f"term ids differ: only in binding {sorted(set(mine) - set(rev))}, only in review {sorted(set(rev) - set(mine))}")
    wrong = [k for k in mine if k in rev and mine[k] != rev[k]]
    if wrong:
        for k in wrong:
            bad(f"{k}: binding says {mine[k]!r}, review says {rev[k]!r}")
    elif set(mine) == set(rev):
        ok(f"all {len(mine)} terms T1..T{len(mine)} carry exactly the Georgian of the review")
    txt = bp.read_text(encoding="utf-8")
    for must in ("ფსონი", "ბიდი"):
        if must not in txt:
            bad(f"the binding must name the retired word {must}")


# ------------------------------------------------------------------ 9
def ref_errors(reg, uri: str, instance) -> list[str]:
    v = Draft202012Validator({"$ref": uri}, registry=reg)
    return sorted(f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message[:140]}" for e in v.iter_errors(instance))


def _half_up(x: float) -> int:
    return int(x + 0.5) if x >= 0 else -int(-x + 0.5)


def derive_validation(targets: dict, rests_on: list[str]) -> dict:
    """answer-contract.md section 6: read from targets.<t>.champion and .backtest of the library's own answer."""
    bad_rows: list[dict] = []
    for t in rests_on:
        x = targets.get(t) or {}
        bt = x.get("backtest")
        if not x.get("ok") or bt is None:
            bad_rows.append({"target": t, "reason_code": "not_tested"})
        elif not x.get("champion"):
            bad_rows.append({"target": t, "reason_code": "no_champion", "n_truth": bt.get("rows"), "n_splits": bt.get("splits")})
        elif bt.get("provisional"):
            bad_rows.append({"target": t, "reason_code": "no_valid_split", "n_truth": bt.get("rows"), "n_splits": 0})
    if not bad_rows:
        status = "validated"
    elif all(r["reason_code"] == "not_tested" for r in bad_rows):
        status = "not_tested"
    else:
        status = "not_validated"
    return {"status": status, "rests_on": list(rests_on), "unvalidated": bad_rows}


def derive_live_bid(p: dict) -> dict:
    """answer-contract.md section 8, applied to a legacy payload that carries no observed_at."""
    car = p["car"]
    amount = car.get("current_bid")
    present = amount is not None
    src = car.get("source")
    anchor = p.get("sale_anchor") or {}
    auction_at = anchor.get("auction_date") if anchor.get("basis") == "auction" else None
    state = "unknown"
    if auction_at:
        state = "past" if auction_at < p["as_of"] else ("today" if auction_at == p["as_of"] else "upcoming")
    return {
        "present": present, "kind": "unknown" if present else "none",
        "amount_seen_usd": _half_up(amount) if present else None,
        "source": src if src in ("copart", "iaai", "apiauctions", "autohelperbot") else None,
        "observed_at": None, "age_s": None,
        "age_state": "unknown" if present else "none", "max_age_h": 6,
        "auction_at": auction_at, "auction_state": state,
        "decision_use": "ignored_unknown_age" if present else "none",
    }


def derive_max_bid(p: dict) -> dict:
    mb, pe, cov = p["max_bid"], p["price_engine"], p["price_engine_coverage"]
    return {
        "usable": mb["usable"], "max_bid": mb["max_bid"], "basis": "vinprice_champion",
        "reference": {
            "source": "price_engine", "label_code": "price_engine_reference", "issued": pe["issued"],
            "max_bid": None, "resale_central": pe.get("central"), "resale_low": pe.get("low"), "delta_pct": None,
            "coverage": {"covered": cov["covered"], "code": cov["code"]},
        },
        "validation": derive_validation(p["targets"], ["resale"]),
        "blocking": mb["blocking"],
    }


def check_baseline(reg, by_name, baseline: Path | None) -> None:
    print("9. P0.7 baseline payloads")
    if baseline is None or not baseline.exists():
        ok("no --baseline directory given; nothing to validate (this check needs the host's ~/platform/baseline)")
        return
    mp = load_json(HERE / "baseline-map.json")
    files = sorted(p for p in baseline.rglob("*.json"))
    matched: list[Path] = []
    n = 0
    for entry in mp["map"]:
        hits = [p for p in files if fnmatch.fnmatch(str(p.relative_to(baseline)), entry["glob"])]
        if not hits:
            bad(f"baseline map entry {entry['glob']} matched no file under {baseline}")
        for p in hits:
            n += 1
            matched.append(p)
            errs = schema_errors(reg, by_name, entry["schema"], load_json(p))
            if errs:
                bad(f"baseline {p.relative_to(baseline)} against {entry['schema']}: {errs[:2]}")
    ok(f"{n} captured payloads checked against legacy-vinprice (the fields the contract reads from the library's answer)")

    # derive the contract's blocks from every successful payload and validate them against the real schemas
    base = "https://contracts.invalid/schemas/"
    n_ok = n_refused = 0
    stats = {"usable": 0, "engine_issued": 0, "bid_present": 0, "auction_flagged": 0, "resale_validated": 0, "new_validated": 0}
    reasons: dict[str, int] = {}
    classes = {"not_a_car": 0, "vin_not_found": 0, "other": 0}
    derive_bad = 0
    for p in matched:
        d = load_json(p)
        if not d["ok"]:
            n_refused += 1
            res = d["resolution"]
            if res["found"] is False:
                classes["vin_not_found"] += 1      # contract: 404 vin_not_found
            elif res["is_car"] is False:
                classes["not_a_car"] += 1          # contract: verdict unknown / not_a_car
            else:
                classes["other"] += 1
            continue
        n_ok += 1
        mb = derive_max_bid(d)
        errs = schema_errors(reg, by_name, "max-bid", mb) or rule_max_bid(mb)
        dv = derive_validation(d["targets"], ["resale", "auction"])
        errs += ref_errors(reg, base + "max-bid.schema.json#/$defs/validation", dv)
        lb = derive_live_bid(d)
        errs += ref_errors(reg, base + "verdict.schema.json#/$defs/liveBid", lb)
        if errs:
            derive_bad += 1
            bad(f"derived contract blocks from {p.name} do not validate: {errs[:2]}")
        stats["usable"] += bool(mb["usable"])
        stats["engine_issued"] += bool(mb["reference"]["issued"])
        stats["bid_present"] += bool(lb["present"])
        stats["auction_flagged"] += dv["status"] == "not_validated"
        stats["resale_validated"] += derive_validation(d["targets"], ["resale"])["status"] == "validated"
        stats["new_validated"] += derive_validation(d["targets"], ["new"])["status"] == "validated"
        for r in dv["unvalidated"]:
            k = f"{r['target']}:{r['reason_code']}(n_truth={r.get('n_truth')},n_splits={r.get('n_splits')})"
            reasons[k] = reasons.get(k, 0) + 1
    if not derive_bad:
        ok(f"the contract's blocks derived from {n_ok} successful payloads (max_bid, deal_validation, live_bid) all validate")
    print(f"   {n_ok} answered, {n_refused} refused: {classes['vin_not_found']} VIN not in vin-central (404 vin_not_found), "
          f"{classes['not_a_car']} not a car (verdict unknown/not_a_car), {classes['other']} other")
    print(f"   of the {n_ok} answered: headline max bid usable {stats['usable']} (the library has no repair figure for the rest, so need_repair); "
          f"price-engine reference issued {stats['engine_issued']}; a bid on the lot with no age {stats['bid_present']} (ignored_unknown_age)")
    print(f"   validation derived: resale validated {stats['resale_validated']}/{n_ok}, new validated {stats['new_validated']}/{n_ok}, "
          f"deal not_validated {stats['auction_flagged']}/{n_ok}; reasons {reasons}")
    if classes["other"]:
        bad(f"{classes['other']} refused payloads fit neither vin_not_found nor not_a_car")
    if n_ok and stats["resale_validated"] != n_ok:
        bad("the resale target is not validated in every payload: the headline max bid would carry a flag; read section 6 of answer-contract.md again")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--emit-matrix", action="store_true")
    ap.add_argument("--baseline", type=Path)
    ap.add_argument("--ka-review", type=Path, default=None)
    a = ap.parse_args()
    if a.emit_matrix:
        sys.stdout.write(matrix_text(load_json(ROOT / "route-policy.json")))
        return 0
    reg, by_name = build_registry()
    check_schemas_and_samples(reg, by_name)
    pol = check_route_policy(reg, by_name)
    if pol.get("gateway"):
        check_openapi(pol)
        check_matrix(pol)
    check_no_values()
    check_ka(a.ka_review or (Path.home() / "platform/scratch/p15-inputs/ka-terms-review.md"))
    check_baseline(reg, by_name, a.baseline)
    print()
    print(f"{passes} checks passed, {len(failures)} failed")
    for f in failures:
        print("  - " + f)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
