#!/usr/bin/env python3
"""P2.6 integration checks against the RUNNING stage Python API on 127.0.0.1:8199. RUNS ON THE GPU HOST ONLY (tools/ci/P2.6.sh starts the app).

    integration.py early              poll /readyz from the first connection: not ready first, a signed request answers 503 models_unavailable, an
                                      unsigned one 401, then ready
    integration.py main               identity over HTTP, the baseline parity of every Demand Lab route through the signed-assertion path, cards,
                                      ETag, error envelopes, ops, legacy pages, class limits, the logs
    integration.py hotswap            (app started on the SCRATCH database) the pointer flip under a 50 req/s probe, and the enqueue routes

Signing: the stage Nest private key (ASSERTION_PRIVATE_KEY, base64 PEM, with ASSERTION_KID) is read from the ENVIRONMENT of this process by the CI
wrapper from the mode-600 file ~/platform/env/stage-api.env. It is used only to sign short-lived test assertions; it never reaches the app and is
never printed. Nothing here prints a token, a DSN or a key.

Exit code 0 only when every check passed. Output: one line per check, "ok:" or "FAIL:".
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import http.client
import importlib.util
import json
import os
import re
import statistics
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization

HOST, PORT = "127.0.0.1", 8199
HOME = Path.home()
PLATFORM = HOME / "platform"
FAILS: list[str] = []


# ---------------------------------------------------------------------------------------------------------------------------- plumbing
def check(name: str, cond: bool, detail: str = "") -> bool:
    print(("ok:   " if cond else "FAIL: ") + name + (f"   [{detail}]" if detail and not cond else (f"   ({detail})" if detail else "")), flush=True)
    if not cond:
        FAILS.append(name)
    return bool(cond)


def head(title: str) -> None:
    print(f"\n== {title}", flush=True)


class Signer:
    ROLE_SCOPES = {"expert": ["models:read", "vin:read"], "admin": ["models:read", "ops:read", "vin:read"],
                   "superadmin": ["models:read", "ops:read", "ops:run", "vin:read"]}

    def __init__(self) -> None:
        raw, self.kid = os.environ.get("ASSERTION_PRIVATE_KEY"), os.environ.get("ASSERTION_KID")
        if not raw or not self.kid:
            sys.exit("ASSERTION_PRIVATE_KEY and ASSERTION_KID must be in the environment (tools/ci/P2.6.sh passes them from the mode-600 file)")
        self.key = serialization.load_pem_private_key(base64.b64decode(raw), None)

    def claims(self, rid: str, role: str = "admin", **over) -> dict:
        now = int(time.time())
        c = {"iss": "vin-nest", "aud": "vin-models", "sub": "7", "email": "p26-test@example.test", "role": role, "scopes": self.ROLE_SCOPES[role],
             "rid": rid, "iat": now, "exp": now + 60, "kid": self.kid}
        c.update(over)
        return c

    def token(self, rid: str, role: str = "admin", **over) -> str:
        return jwt.encode(self.claims(rid, role, **over), self.key, algorithm="ES256", headers={"kid": self.kid})


SIGNER: Signer | None = None


def call(path: str, role: str | None = "expert", method: str = "GET", *, body=None, headers=None, token=None, rid=None, conn=None, timeout=60):
    """(status, response headers (lower-case dict), body bytes, rid). role=None sends no assertion."""
    rid = rid or str(uuid.uuid4())
    h = {"X-Request-Id": rid}
    if token is not None:
        h["X-Platform-Identity"] = token
    elif role is not None:
        h["X-Platform-Identity"] = SIGNER.token(rid, role)
    h.update(headers or {})
    payload = None
    if body is not None:
        payload = body if isinstance(body, (bytes, str)) else json.dumps(body)
        h.setdefault("Content-Type", "application/json")
    c = conn or http.client.HTTPConnection(HOST, PORT, timeout=timeout)
    c.request(method, path, body=payload, headers=h)
    r = c.getresponse()
    data = r.read()
    out = (r.status, {k.lower(): v for k, v in r.getheaders()}, data, rid)
    if conn is None:
        c.close()
    return out


def jbody(data: bytes):
    try:
        return json.loads(data)
    except ValueError:
        return None


def pid() -> int | None:
    try:
        return int((PLATFORM / "run" / "p26-api.pid").read_text())
    except (OSError, ValueError):
        return None


def rss_mb(p: int | None = None) -> float | None:
    p = p or pid()
    try:
        for line in Path(f"/proc/{p}/status").read_text().splitlines():
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) / 1024.0
    except OSError:
        return None
    return None


def mem_available_mb() -> int:
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) // 1024
    return 0


def load_module(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def validate(schema_file: str, body) -> list[str]:
    """Contract schema errors, using the helper of the unit tests (None-safe when the contracts are not in the release)."""
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from tests.server import helpers
    return helpers.validate(schema_file, body)


def envelope_ok(status: int, data: bytes, rid: str, want_status: int, want_code: str, name: str) -> dict | None:
    b = jbody(data)
    errs = validate("error.schema.json", b) if isinstance(b, dict) else ["not an object"]
    ok = status == want_status and isinstance(b, dict) and b.get("code") == want_code and b.get("rid") == rid and not errs
    check(name, ok, f"http {status}, code {b.get('code') if isinstance(b, dict) else '?'}, rid match {isinstance(b, dict) and b.get('rid') == rid}, schema {errs[:2]}")
    return b if isinstance(b, dict) else None


# ---------------------------------------------------------------------------------------------------------------------------- early
def mode_early(timeout: float) -> int:
    head("early: /readyz is false until the store is loaded; a request in that window is 503, an unsigned one 401")
    t0 = time.time()
    saw_not_ready = saw_503 = saw_401 = livez_checked = False
    first_ready = None
    reasons = set()
    while time.time() - t0 < timeout:
        try:
            st, hd, data, rid = call("/readyz", None, timeout=5)
        except OSError:
            time.sleep(0.05)
            continue
        b = jbody(data) or {}
        if st == 503:
            if not saw_not_ready:
                check("a not-ready /readyz is status only (no data)", set(b) <= {"status", "state", "reason", "store_generation", "last_assertion_skew_s"} and b.get("status") == "not_ready", str(b))
            saw_not_ready = True
            reasons.add(b.get("reason"))
            s2, h2, d2, r2 = call("/m/lab/meta", "expert")
            if s2 == 503 and (jbody(d2) or {}).get("code") == "models_unavailable":
                saw_503 = True
            s3, h3, d3, r3 = call("/m/lab/meta", None)
            if s3 == 401 and (jbody(d3) or {}).get("code") == "assertion_missing":
                saw_401 = True
            if not livez_checked:
                livez_checked = True
                lz = call("/livez", None, timeout=5)
                check("/livez answers 200 while /readyz is false", lz[0] == 200, str(lz[0]))
        elif st == 200:
            first_ready = time.time() - t0
            break
        time.sleep(0.05)
    check("/readyz was false before it was true (the store is built under a lock behind it)", saw_not_ready, f"reasons seen: {sorted(r for r in reasons if r)}")
    check("a signed request while not ready answers 503 models_unavailable", saw_503)
    check("an unsigned request while not ready answers 401 (it learns nothing about readiness)", saw_401)
    check("/readyz became true", first_ready is not None, f"after {first_ready:.1f} s from the first connection" if first_ready is not None else "timeout")
    return 1 if FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- main
LAB_PATHS: list[str] = []


def mode_main(args) -> int:
    global LAB_PATHS
    tools = Path(args.tools)
    baseline = Path(args.baseline)
    compare = load_module(tools / "compare.py", "p07_compare")
    meta_as_of = json.loads((baseline / "as_of.json").read_text())
    snap_as_of, explicit = meta_as_of["snapshot_asof_legacy_routes"], meta_as_of["explicit_as_of_vinprice"]
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from platform_models.server import identity
    data_root = PLATFORM / "data"

    def fit_files() -> dict:
        out = {}
        for p in data_root.rglob("*.pkl"):
            try:
                st = p.stat()
                out[str(p)] = (st.st_size, st.st_mtime_ns)
            except OSError:
                pass
        return out

    head("0. the process")
    st, hd, data, rid = call("/readyz", None)
    check("/readyz is ready", st == 200 and (jbody(data) or {}).get("status") == "ready", data[:120].decode())
    p = pid()
    r0 = rss_mb(p)
    print(f"   RECORDED: RSS right after startup {r0:.0f} MB (pid {p}); the unmodified library is expected to reach about 8 GB once its caches are built (target 4.5 GB is P3.1)")
    fits_before = fit_files()

    # ------------------------------------------------------------------------------------------------------------ identity over HTTP
    head("1. identity: unsigned, expired, wrong audience, wrong key, wrong algorithm; the real stage key is accepted")
    paths_get = [pp for pp in (x.path for x in identity.POLICY if x.method == "GET") if "{" not in pp]
    implemented = []
    for pp in paths_get:
        st, hd, data, rid = call(pp, None)
        if st == 404:
            continue
        implemented.append(pp)
        b = jbody(data) or {}
        if not (st == 401 and b.get("code") == "assertion_missing" and b.get("rid") == rid):
            check(f"unsigned {pp} is 401 assertion_missing", False, f"http {st} {b.get('code')}")
    for card in ("/m/models/resale.blend",):
        st, hd, data, rid = call(card, None)
        check("unsigned /m/models/{card_id} is 401", st == 401)
    check(f"every implemented route answers an unsigned request with 401 assertion_missing ({len(implemented)} GET routes)", not [f for f in FAILS if f.startswith("unsigned ")])
    missing_routes = sorted(set(paths_get) - set(implemented))
    print(f"   routes in the policy that this package does not serve (404, owned by P2.7 and later): {missing_routes}")
    rid = str(uuid.uuid4())
    st, hd, data, _ = call("/m/lab/meta", token=SIGNER.token(rid, "expert", iat=int(time.time()) - 200, exp=int(time.time()) - 140), rid=rid)
    envelope_ok(st, data, rid, 401, "assertion_expired", "an expired assertion is 401 assertion_expired")
    rid = str(uuid.uuid4())
    st, hd, data, _ = call("/m/lab/meta", token=SIGNER.token(rid, "expert", aud="vin-other"), rid=rid)
    envelope_ok(st, data, rid, 401, "assertion_invalid", "a wrong-audience assertion is 401 assertion_invalid")
    rid = str(uuid.uuid4())
    from cryptography.hazmat.primitives.asymmetric import ec
    rogue = ec.generate_private_key(ec.SECP256R1())
    st, hd, data, _ = call("/m/lab/meta", token=jwt.encode(SIGNER.claims(rid, "superadmin"), rogue, algorithm="ES256", headers={"kid": SIGNER.kid}), rid=rid)
    b = envelope_ok(st, data, rid, 401, "assertion_invalid", "an assertion signed with another key (same kid) is refused")
    check("assertion_invalid never says which check failed", b is not None and "signature" not in b.get("message", "").lower() and "key" not in b.get("message", "").lower(), str(b))
    rid = str(uuid.uuid4())
    hs = jwt.encode(SIGNER.claims(rid, "superadmin"), "x" * 40, algorithm="HS256", headers={"kid": SIGNER.kid})
    st, hd, data, _ = call("/m/lab/meta", token=hs, rid=rid)
    envelope_ok(st, data, rid, 401, "assertion_invalid", "an HS256 assertion is refused (no fallback algorithm)")
    rid = str(uuid.uuid4())
    st, hd, data, _ = call("/m/lab/meta", token=SIGNER.token(str(uuid.uuid4()), "expert"), rid=rid)
    envelope_ok(st, data, rid, 401, "assertion_invalid", "an assertion for another request id is refused")
    st, hd, data, rid = call("/m/lab/meta", "expert", headers={"Cookie": "vc_session_stage=abc; vc_session=def", "Authorization": "Bearer abc.def.ghi"})
    check("a signed request with junk cookies and a Bearer header is served (they are stripped, not read)", st == 200)
    rid = str(uuid.uuid4())
    st, hd, data, _ = call("/m/lab/meta", None, headers={"Authorization": "Bearer " + SIGNER.token(rid, "superadmin"), "Cookie": "x=" + SIGNER.token(rid, "superadmin")}, rid=rid)
    envelope_ok(st, data, rid, 401, "assertion_missing", "a Bearer token or a cookie is not an identity")
    st, hd, data, rid = call("/m/lab/meta", "expert")
    check("the assertion signed with the stage key is accepted (kid " + SIGNER.kid + ")", st == 200)
    check("every response carries X-Request-Id equal to the request's", hd.get("x-request-id") == rid)
    st, hd, data, rid = call("/m/ops/monitor", "expert")
    envelope_ok(st, data, rid, 403, "forbidden_role", "an expert on /m/ops/monitor is 403 forbidden_role")
    st, hd, data, rid = call("/m/ops/promote", "admin", "POST", body={"snapshot_set_id": 1})
    envelope_ok(st, data, rid, 403, "forbidden_role", "an admin on POST /m/ops/promote is 403 forbidden_role")
    rs = [call("/readyz", None)[0], call("/livez", None)[0]]
    check("/livez and /readyz answer without an assertion", rs == [200, 200], str(rs))
    st, hd, data, rid = call("/readyz", None)
    b = jbody(data) or {}
    check("/readyz reports the clock skew measured on the last assertion", isinstance(b.get("last_assertion_skew_s"), (int, float)), str(b))

    # ------------------------------------------------------------------------------------------------------------ parity
    head("2. the baseline parity run: every Demand Lab route, through the signed-assertion path, with the baseline's explicit as_of values")
    table = [l.rstrip("\n").split("\t") for l in (tools / "routes.tsv").read_text().splitlines() if l.strip() and not l.startswith("#")]
    ORACLE_ENV = {"vinprice_meta": [("oracle", "reachable"), ("oracle", "url")]}

    def drop(raw: bytes, paths) -> bytes:
        o = json.loads(raw)
        for path in paths:
            d = o
            for k in path[:-1]:
                d = d.get(k, {}) if isinstance(d, dict) else {}
            if isinstance(d, dict):
                d.pop(path[-1], None)
        return json.dumps(o).encode()

    def mapped(path: str) -> str:
        if path.startswith("/api/models") or path.startswith("/api/glossary"):
            return "/m" + path[len("/api"):]
        return "/m/lab" + path[len("/api"):]

    n_equal = n_diff = 0
    rows = []
    torch_first, rss_steps, rss_last = None, [], rss_mb()

    def after_route(name: str) -> None:
        """Record what each route did to the process: the first one after which torch is in sys.modules, and every RSS step over 250 MB."""
        nonlocal torch_first, rss_last
        st_, hd_, d_, _ = call("/m/ops/monitor", "admin")
        rt_ = (jbody(d_) or {}).get("runtime") or {}
        if torch_first is None and rt_.get("torch_loaded"):
            torch_first = name
        now_rss = rt_.get("rss_mb")
        if isinstance(now_rss, (int, float)) and rss_last is not None and now_rss - rss_last > 250:
            rss_steps.append((name, round(now_rss - rss_last)))
        if isinstance(now_rss, (int, float)):
            rss_last = now_rss

    for rid_name, det, cls, raw_path in table:
        path = raw_path.replace("{SNAP}", snap_as_of).replace("{ASOF}", explicit)
        if cls == "paid":
            lab = "/m/lab" + path[len("/api"):]
            st, hd, data, rid = call(lab, "superadmin")
            envelope_ok(st, data, rid, 404, "not_found", f"{rid_name}: the language-model route is not mounted (404)")
            continue
        if rid_name == "vinprice":
            print("   skip vinprice: it resolves the VIN through the VIN Oracle, which is folded in and injected in-process by P2.7; with no Oracle the library falls back to the frozen snapshot and the body legitimately differs")
            continue
        url = mapped(path)
        t0 = time.time()
        st, hd, data, rid = call(url, "expert", timeout=900)
        while b'"warming":true' in data and time.time() - t0 < 900:   # the library starts a background warm for fits it has not loaded: wait, as the P1.4 run did
            time.sleep(10)
            st, hd, data, rid = call(url, "expert", timeout=900)
        secs = time.time() - t0
        want_f = baseline / "routes" / f"{rid_name}.json"
        want_raw, got_raw = want_f.read_bytes(), data
        # the one deliberate difference from the baseline: plain names and Georgian event fields (platform_models/server/plain_words.py)
        from platform_models.server import plain_words
        want_raw = plain_words.rewrite_bytes(want_raw)
        if rid_name in ORACLE_ENV:
            want_raw, got_raw = (drop(b, ORACLE_ENV[rid_name]) for b in (want_raw, got_raw))
        want = hashlib.sha256(compare.canon_bytes(want_raw, rid_name)).hexdigest()
        got = hashlib.sha256(compare.canon_bytes(got_raw, rid_name)).hexdigest()
        ok = st == 200 and got == want
        n_equal += ok
        n_diff += (not ok)
        rows.append((rid_name, url, st, hd, got[:12], want[:12], secs))
        check(f"{rid_name:30s} {url[:60]}", ok, f"http {st}, {len(data)} B, {secs:.1f} s, canon {got[:12]} baseline {want[:12]}")
        after_route(rid_name)
    expected = len([1 for r in table if r[2] != "paid" and r[0] != "vinprice"])
    check(f"parity: {n_equal} of {expected} routes equal the baseline hash, {n_diff} differ", n_diff == 0 and n_equal == expected)
    print(f"   RECORDED: parity routes {n_equal} equal, {n_diff} different; the 2 language-model routes are 404; vinprice is P2.7's")
    print(f"   RECORDED: torch entered sys.modules during the parity run at route: {torch_first or 'never'}; RSS steps over 250 MB (route, MB): {rss_steps}")

    head("2b. the facts headers on number-bearing answers (docs/contracts/answer-contract.md section 2)")
    st, hd, data, rid = call("/m/lab/meta", "expert")
    snapname = (jbody(data) or {}).get("snapshot")
    st, hd, data, rid = call("/m/lab/price?unit=TOYOTA%20Camry%20%5BXV50%5D&year=2015&mileage=120000&asof=" + snap_as_of + "&lang=en", "expert")
    check("a number route carries X-Snapshot-Set-Id, X-Snapshot, X-Data-As-Of, X-As-Of, X-Served-From", st == 200 and all(hd.get(k) for k in
          ("x-snapshot-set-id", "x-snapshot", "x-data-as-of", "x-as-of", "x-served-from")), str({k: v for k, v in hd.items() if k.startswith("x-")}))
    check("X-Snapshot-Set-Id is the serving set and X-Snapshot is the derived snapshot name", hd.get("x-snapshot") == snapname and re.fullmatch(r"\d+", hd.get("x-snapshot-set-id", "")) is not None,
          f"{hd.get('x-snapshot-set-id')} {hd.get('x-snapshot')} vs {snapname}")
    check("X-As-Of echoes the request's asof", hd.get("x-as-of") == snap_as_of, str(hd.get("x-as-of")))
    st, hd, data, rid = call("/m/lab/series?grain=market&key=all", "expert")
    check("a number route without an as_of parameter has no X-As-Of", st == 200 and "x-as-of" not in hd and hd.get("x-snapshot-set-id"))
    st, hd, data, rid = call("/m/lab/duration?unit=TOYOTA%20Camry%20%5BXV50%5D&tenure=0", "expert")
    check("a snapshot-default as_of route fills X-As-Of with the data as-of", st == 200 and hd.get("x-as-of") == hd.get("x-data-as-of"), str((hd.get("x-as-of"), hd.get("x-data-as-of"))))
    st, hd, data, rid = call("/m/lab/meta", "expert")
    check("a status route (meta) carries no snapshot facts headers", st == 200 and "x-snapshot-set-id" not in hd)
    st, hd, data, rid = call("/m/lab/price?unit=NO%20SUCH%20UNIT&year=2015&mileage=120000", "expert")
    check("an error answer carries no snapshot facts headers", st >= 400 and "x-snapshot-set-id" not in hd, f"http {st}")

    # ------------------------------------------------------------------------------------------------------------ cards
    head("3. model cards and glossary with ETag")
    for url, name in (("/m/models", "index"), ("/m/models?cards=true", "all cards"), ("/m/models/resale.blend?live=true", "one card"), ("/m/glossary", "glossary"),
                      ("/m/glossary?term=crps", "one term")):
        st, hd, data, rid = call(url, "expert")
        et = hd.get("etag", "")
        ok = st == 200 and re.fullmatch(r'"[0-9a-f]{32}"', et) is not None and "must-revalidate" in hd.get("cache-control", "")
        check(f"{name}: 200 with a strong ETag", ok, f"http {st} etag {et}")
        if url in ("/m/models", "/m/glossary", "/m/glossary?term=crps"):
            st2, hd2, data2, _ = call(url, "expert", headers={"If-None-Match": et})
            check(f"{name}: If-None-Match answers 304 with no body", st2 == 304 and data2 == b"", f"http {st2}, {len(data2)} B")
            st3, hd3, data3, _ = call(url, "expert", headers={"If-None-Match": '"nope"'})
            check(f"{name}: another validator answers 200", st3 == 200)
    st, hd, data, rid = call("/m/models/no.such.card", "expert")
    envelope_ok(st, data, rid, 404, "not_found", "an unknown card is 404 not_found")
    st, hd, data, rid = call("/m/glossary?term=zzz-not-a-term", "expert")
    envelope_ok(st, data, rid, 404, "not_found", "an unknown glossary term is 404 not_found")

    # ------------------------------------------------------------------------------------------------------------ errors
    head("4. error envelopes and routes that must not exist")
    st, hd, data, rid = call("/m/lab/price?unit=x&year=notanumber", "expert")
    b = envelope_ok(st, data, rid, 422, "validation_failed", "a bad query value is 422 validation_failed")
    check("validation details name the field and never echo the input", b is not None and any(d["field"] == "year" for d in b.get("details", [])) and "notanumber" not in json.dumps(b), str(b))
    st, hd, data, rid = call("/m/lab/vinprice/estimate?make=TOYOTA&model=Camry&year=2015&as_of=banana", "expert")
    envelope_ok(st, data, rid, 422, "as_of_invalid", "an as_of that is not a date is 422 as_of_invalid")
    st, hd, data, rid = call("/m/lab/vinprice/estimate?make=TOYOTA&model=Camry&year=2015&as_of=2020-01-01", "expert")
    b = envelope_ok(st, data, rid, 422, "as_of_before_data", "an as_of inside the data is 422 as_of_before_data")
    check("as_of_before_data carries params.earliest as a date", b is not None and re.fullmatch(r"\d{4}-\d{2}-\d{2}", str((b.get("params") or {}).get("earliest", ""))) is not None, str(b))
    for url, name in (("/m/lab/api/meta", "the mounted form /m/lab/api/meta"), ("/m/lab/narrate", "/m/lab/narrate"), ("/m/lab/analyst/break", "/m/lab/analyst/break"),
                      ("/m/lab/models", "/m/lab/models"), ("/m/lab/glossary", "/m/lab/glossary"), ("/m/lab/docs", "/m/lab/docs"),
                      ("/m/lab/openapi.json", "/m/lab/openapi.json"), ("/docs", "/docs"), ("/openapi.json", "/openapi.json"), ("/redoc", "/redoc"),
                      ("/m/lab/api/narrate", "/m/lab/api/narrate"), ("/m/lab/meta/", "/m/lab/meta/ with a trailing slash")):
        st, hd, data, rid = call(url, "superadmin")
        envelope_ok(st, data, rid, 404, "not_found", f"{name} is 404 not_found")

    # ------------------------------------------------------------------------------------------------------------ ops
    head("5. ops routes (admin and above)")
    st, hd, data, rid = call("/m/ops/monitor", "admin")
    b = jbody(data) or {}
    keys = {"host", "pace", "raw", "runs", "gpu", "card", "watchdog", "stages", "db", "runtime"}
    check("monitor has the legacy overview keys plus db and runtime", st == 200 and keys <= set(b), f"http {st} keys {sorted(b)}")
    rt = b.get("runtime") or {}
    check("monitor.runtime reports pid, rss, torch_loaded, store facts and limits", all(k in rt for k in ("pid", "rss_mb", "torch_loaded", "store", "limits")), str(sorted(rt)))
    check("monitor.db is available and lists the runs table", (b.get("db") or {}).get("available") is True, str(b.get("db"))[:200])
    print(f"   RECORDED: torch in sys.modules after startup and the parity run: {rt.get('torch_loaded')}; RSS reported by the process {rt.get('rss_mb')} MB; store build {((rt.get('store') or {}).get('build_s'))} s")
    for url, name in (("/m/ops/training", "training"), ("/m/ops/outcomes/tags", "outcomes tags"), ("/m/ops/policy", "policy"), ("/m/ops/snapshots", "snapshots"), ("/m/ops/runs", "runs")):
        st, hd, data, rid = call(url, "admin")
        check(f"{name}: 200 JSON for an admin", st == 200 and isinstance(jbody(data), dict), f"http {st}")
        st, hd, data, rid = call(url, "expert")
        check(f"{name}: 403 for an expert", st == 403)
    st, hd, data, rid = call("/m/ops/snapshots", "admin")
    b = jbody(data) or {}
    ptr = (b.get("pointer") or {}).get("serving") or {}
    check("snapshots: the serving pointer and the sets are listed", isinstance(ptr.get("snapshot_set_id"), int) and len(b.get("sets", [])) >= 1, str(b)[:300])
    serving = ptr.get("snapshot_set_id")
    srow = next((s for s in b.get("sets", []) if s["id"] == serving), {})
    check("snapshots: the serving set shows its six promote gates as passed", set((srow.get("promote") or {}).get("gates", {}).values()) == {True} and len((srow.get("promote") or {}).get("gates", {})) == 6,
          str(srow.get("promote")))
    check("snapshots: this process serves the pointer's set", (b.get("serving_in_this_process") or {}).get("snapshot_set_id") == serving)
    st, hd, data, rid = call("/m/ops/runs/999999999", "admin")
    envelope_ok(st, data, rid, 404, "not_found", "an unknown run is 404 not_found")
    st, hd, data, rid = call("/m/ops/runs/abc", "admin")
    envelope_ok(st, data, rid, 422, "validation_failed", "a run id that is not a number is 422")
    st, hd, data, rid = call("/m/ops/runs/99999999999999999999999", "admin")
    envelope_ok(st, data, rid, 422, "validation_failed", "a run id beyond bigint is 422, not a database error")
    st, hd, data, rid = call("/m/ops/runs?limit=0", "admin")
    envelope_ok(st, data, rid, 422, "validation_failed", "limit=0 is 422")
    st, hd, data, rid = call("/m/ops/outcomes/tags", "admin")
    tags = jbody(data) or {}
    cached = [t for t in tags.get("tags", []) if t.get("cached")]
    if cached:
        tag = (tags.get("default") if tags.get("default") in {t["tag"] for t in cached} else cached[0]["tag"])
        t0 = time.time()
        st, hd, data, rid = call(f"/m/ops/outcomes?tag={tag}", "admin", timeout=120)
        b = jbody(data) or {}
        check(f"outcomes for the cached tag {tag}: 200 with the library's document (it carries its own meta)", st == 200 and "meta" in b, f"http {st}, {time.time() - t0:.1f} s")
        check("outcomes is a number route: facts headers present", bool(hd.get("x-snapshot-set-id")))
    else:
        print(f"   note: no outcomes tag is cached on stage ({[t.get('tag') for t in tags.get('tags', [])]}); the compute path is not exercised because it would write into the registered derived directory")
    st, hd, data, rid = call("/m/ops/outcomes?tag=no-such-tag", "admin")
    envelope_ok(st, data, rid, 404, "not_found", "an unknown outcomes tag is 404 not_found")

    head("5b. run actions: validation only on the stage database (an accepted job is tested on the scratch database in the hotswap run)")
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "not.a.kind"})
    envelope_ok(st, data, rid, 422, "validation_failed", "POST /m/ops/jobs with an unknown kind is 422")
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "backtest.market", "extra": 1})
    envelope_ok(st, data, rid, 422, "validation_failed", "POST /m/ops/jobs with an unknown field is 422")
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body="{not json")
    envelope_ok(st, data, rid, 422, "validation_failed", "POST /m/ops/jobs with a broken body is 422")
    st, hd, data, rid = call("/m/ops/promote", "superadmin", "POST", body={"snapshot_set_id": serving})
    b = envelope_ok(st, data, rid, 422, "validation_failed", "promoting the set that is already serving is 422 already_serving")
    check("the detail names the reason", b is not None and (b.get("details") or [{}])[0].get("issue") == "already_serving", str(b))
    st, hd, data, rid = call("/m/ops/promote", "superadmin", "POST", body={"snapshot_set_id": 999999})
    b = envelope_ok(st, data, rid, 422, "validation_failed", "promoting a set that does not exist is 422 no_such_set")
    st, hd, data, rid = call("/m/ops/rollback", "superadmin", "POST")
    b = envelope_ok(st, data, rid, 422, "validation_failed", "rolling back with no previous set is 422 nothing_to_roll_back")
    check("the detail names the reason", b is not None and (b.get("details") or [{}])[0].get("issue") == "nothing_to_roll_back", str(b))
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body=b"x" * 2_000_000)
    envelope_ok(st, data, rid, 413, "payload_too_large", "a 2 MB body is 413 payload_too_large")

    # ------------------------------------------------------------------------------------------------------------ legacy pages
    head("6. the legacy pages, rewritten at serve time")
    for url, name in (("/m/ops/legacy/", "monitor page"), ("/m/ops/legacy", "monitor page without the slash"), ("/m/ops/legacy/outcomes", "outcomes page")):
        st, hd, data, rid = call(url, "admin")
        html = data.decode("utf-8", "replace")
        ok = (st == 200 and hd.get("content-type", "").startswith("text/html") and '<base href="/api/m/ops/legacy/">' in html and "5173" not in html
              and "frame-ancestors 'self'" in hd.get("content-security-policy", "") and hd.get("cache-control") == "no-store")
        check(f"{name}: 200 HTML, base tag, no old port, frame-ancestors 'self', no-store", ok, f"http {st} {hd.get('content-type')}")
        st, hd, data, rid = call(url, "expert")
        check(f"{name}: 403 for an expert", st == 403)

    # ------------------------------------------------------------------------------------------------------------ limits
    head("7. class limits under a burst")
    results = []

    def burst():
        st, hd, data, rid = call("/m/lab/regime", "expert", timeout=120)
        results.append((st, jbody(data) if st == 429 else None, hd))
    ths = [threading.Thread(target=burst) for _ in range(48)]
    [t.start() for t in ths]
    [t.join() for t in ths]
    codes = sorted({r[0] for r in results})
    n429 = sum(1 for r in results if r[0] == 429)
    check("a burst of 48 concurrent light requests gets only 200 or 429, never a 5xx", set(codes) <= {200, 429}, str(codes))
    check("every refusal is a valid route_class_full envelope with Retry-After", all((r[1] or {}).get("code") == "route_class_full" and r[2].get("retry-after") and not validate("error.schema.json", r[1]) for r in results if r[0] == 429),
          "")
    print(f"   RECORDED: of 48 concurrent /m/lab/regime requests {len(results) - n429} answered 200 and {n429} answered 429 (light limit 16 in flight)")
    st, hd, data, rid = call("/m/ops/monitor", "admin")
    lim = ((jbody(data) or {}).get("runtime") or {}).get("limits", {})
    check("the limiter shows nothing left in flight afterwards", all(v["in_flight"] <= 1 for v in lim.values()), str(lim))

    # ------------------------------------------------------------------------------------------------------------ the log
    head("8. the log")
    logp = Path(args.log)
    if logp.exists():
        text = logp.read_text(errors="replace")
        lines = [json.loads(l) for l in text.splitlines() if l.startswith("{")]
        reqs = [l for l in lines if l.get("event") == "request"]
        check("one JSON line per request with rid, route template, status and ms", len(reqs) > 100 and all(k in reqs[0] for k in ("rid", "route", "status", "ms", "method", "snapshot_set_id")), f"{len(reqs)} request lines")
        check("no token, cookie or key appears in the log", "eyJ" not in text and "vc_session" not in text and "BEGIN" not in text)
        ex = next((l for l in reqs if l.get("route") == "/m/lab/price" and l.get("status") == 200), {})
        check("a served number route logs its user, role and snapshot set", ex.get("role") == "expert" and ex.get("user") == "7" and ex.get("snapshot_set_id") is not None, str(ex))
        check("a rejected assertion is logged with a reason code and the rid, without the token", any(l.get("event") == "assertion_rejected" and l.get("reason") and l.get("rid") for l in lines))
    else:
        check("the app log exists", False, str(logp))

    head("9. what the run left behind")
    fits_after = fit_files()
    new = sorted(set(fits_after) - set(fits_before))
    changed = sorted(k for k in fits_before if k in fits_after and fits_before[k] != fits_after[k])
    check(f"no fit pickle was written under the stage data root ({len(fits_before)} before, {len(fits_after)} after)", not new and not changed, str((new + changed)[:3]))
    st, hd, data, rid = call("/m/ops/monitor", "admin")
    rt = (jbody(data) or {}).get("runtime") or {}
    print(f"   RECORDED: RSS after the full run {rss_mb():.0f} MB (process view {rt.get('rss_mb')}); torch in sys.modules: {rt.get('torch_loaded')}; MemAvailable now {mem_available_mb()} MB")
    return 1 if FAILS else 0


# ---------------------------------------------------------------------------------------------------------------------------- hotswap
def mode_hotswap(args) -> int:
    scratch = args.scratch_db
    pgs = args.pgs
    head(f"hotswap: the app serves set 1 from the scratch database {scratch}; the pointer is flipped under a 50 req/s probe")

    def sql(q: str) -> str:
        r = subprocess.run([pgs, "psql", "-d", scratch, "-At", "-c", q], capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            raise RuntimeError("psql failed: " + r.stderr.strip()[:300])
        return r.stdout.strip()

    st, hd, data, rid = call("/readyz", None)
    b0 = jbody(data) or {}
    check("the app is ready on the scratch database", st == 200, str(b0))
    gen0 = b0.get("store_generation")
    st, hd, data, rid = call("/m/ops/snapshots", "admin")
    sn = jbody(data) or {}
    serving0 = ((sn.get("pointer") or {}).get("serving") or {}).get("snapshot_set_id")
    check("the scratch pointer serves a set and a second set exists to flip to", serving0 is not None and len(sn.get("sets", [])) >= 2, str(sn)[:300])
    other = next(s["id"] for s in sn["sets"] if s["id"] != serving0)
    print(f"   serving set {serving0}, flip target set {other}")

    log: list[tuple[float, int, float, str]] = []       # (t, status, latency, set header); appended by two threads (list.append is atomic)
    stop = threading.Event()
    ready_log: list[tuple[float, dict]] = []

    def probe():
        conn = None
        period, nxt = 1 / 5.0, time.perf_counter()       # ten probe threads at 5 per second each: an offered load of 50 requests per second even
        #                                                  while the server stalls (a closed loop of fewer threads would slow down with the server)
        while not stop.is_set():
            t0 = time.perf_counter()
            try:
                if conn is None:
                    conn = http.client.HTTPConnection(HOST, PORT, timeout=30)
                # a NUMBER route: only those carry X-Snapshot-Set-Id (meta is a status route and carries none)
                st, hd, data, _ = call("/m/lab/series?grain=market&key=all", "expert", conn=conn)
                log.append((time.time(), st, time.perf_counter() - t0, hd.get("x-snapshot-set-id", "")))
            except Exception as e:  # noqa: BLE001
                log.append((time.time(), -1, time.perf_counter() - t0, type(e).__name__))
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass
                conn = None
            nxt += period
            d = nxt - time.perf_counter()
            if d > 0:
                time.sleep(d)
            else:
                nxt = time.perf_counter()

    def readyz_poll():
        while not stop.is_set():
            try:
                st, hd, data, _ = call("/readyz", None, timeout=5)
                ready_log.append((time.time(), jbody(data) or {}))
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.25)

    th = [threading.Thread(target=probe) for _ in range(10)] + [threading.Thread(target=readyz_poll)]
    [t.start() for t in th]
    rss_before = rss_mb()
    seen = {"rss_peak": rss_before or 0.0, "mem_min": mem_available_mb()}
    time.sleep(4)

    def wait_for(setid: str, timeout: float = 300) -> float | None:
        t0 = time.time()
        while time.time() - t0 < timeout:
            if any(x[3] == setid and x[1] == 200 and x[0] >= t0 for x in log[-60:]):
                return time.time() - t0
            seen["rss_peak"] = max(seen["rss_peak"], rss_mb() or 0.0)
            seen["mem_min"] = min(seen["mem_min"], mem_available_mb())
            time.sleep(0.2)
        return None

    flips = []
    current = serving0
    for target in (other, serving0):
        # serving moves to the target and the old serving set becomes 'previous', in one transaction (what models.promote_set does)
        sql(f"INSERT INTO models.pointer (name, snapshot_set_id, note) VALUES ('previous', {current}, 'p26 scratch flip') "
            f"ON CONFLICT (name) DO UPDATE SET snapshot_set_id = EXCLUDED.snapshot_set_id, note = EXCLUDED.note, updated_at = now(); "
            f"UPDATE models.pointer SET snapshot_set_id = {target}, note = 'p26 scratch flip', updated_at = now() WHERE name = 'serving'")
        current = target
        took = wait_for(str(target))
        flips.append((target, took))
        check(f"after the flip to set {target} the answers carry X-Snapshot-Set-Id {target}", took is not None, f"{took:.1f} s" if took is not None else "never within 300 s")
        time.sleep(3)
    time.sleep(2)
    stop.set()
    [t.join() for t in th]

    total = len(log)
    bad = [x for x in log if x[1] != 200]
    lat = sorted(x[2] for x in log if x[1] == 200)
    span = log[-1][0] - log[0][0]
    p = lambda q: lat[min(len(lat) - 1, int(len(lat) * q))] * 1000   # noqa: E731
    check(f"zero failed requests in the probe ({total} requests over {span:.0f} s, {total / span:.1f} req/s)", not bad, f"{len(bad)} failed, first: {bad[:3]}")
    per_s: dict[int, int] = {}
    for x in log:
        per_s[int(x[0])] = per_s.get(int(x[0]), 0) + 1
    med = statistics.median(per_s.values())
    check("the probe ran at about 50 req/s (median answered requests per second)", med >= 45, f"median {med:.0f} per second, {total / span:.1f} on average")
    print(f"   RECORDED: answered requests per second: median {med:.0f}, lowest second {min(per_s.values())} (the library's store build holds the GIL for about 2 s per swap; "
          f"no request failed, but every request in flight then waits: p99 above and max)")
    # runs of the same header in completion order; two probe threads can reorder neighbours by a few ms, so runs shorter than 5 answers are noise
    runs: list[list] = []
    for x in sorted(log):
        if x[1] == 200:
            if runs and runs[-1][0] == x[3]:
                runs[-1][1] += 1
            else:
                runs.append([x[3], 1])
    seq = []
    for hdr, n in runs:
        if n >= 5 and (not seq or seq[-1] != hdr):
            seq.append(hdr)
    check("the answers moved 1 -> 2 -> 1 (or the reverse) exactly once each way, no flapping", seq == [str(serving0), str(other), str(serving0)], str(seq))
    print(f"   RECORDED: probe latency p50 {p(0.5):.1f} ms, p95 {p(0.95):.1f} ms, p99 {p(0.99):.1f} ms, max {lat[-1] * 1000:.1f} ms; flip to first answer on the new set: " +
          ", ".join(f"set {s}: {t:.1f} s" for s, t in flips if t is not None))
    check("the swap woke on NOTIFY, it did not wait for the 30 s poll", all(t is not None and t < 25 for _, t in flips), str(flips))
    gens = [r[1].get("store_generation") for r in ready_log if isinstance(r[1].get("store_generation"), int)]
    check("/readyz store_generation went up once per swap", gens and max(gens) == (gen0 or 1) + 2, f"{gen0} -> {max(gens) if gens else '?'}")
    check("/readyz said swapping while a new store was being built, and was ready throughout", any(r[1].get("state") == "swapping" for r in ready_log) and all(r[1].get("status") == "ready" for r in ready_log),
          str(sorted({(r[1].get("status"), r[1].get("state")) for r in ready_log})))
    rss_after = rss_mb()
    rss_peak, mem_min = seen["rss_peak"], seen["mem_min"]
    print(f"   RECORDED: RSS before {rss_before:.0f} MB, peak during the swaps {rss_peak:.0f} MB, after {rss_after:.0f} MB; lowest MemAvailable during the run {mem_min} MB")
    check("the old store was freed (RSS after the swaps is below the peak and within 2 GB of the start)", rss_after < rss_peak and rss_after < rss_before + 2000, f"{rss_before:.0f} -> {rss_peak:.0f} -> {rss_after:.0f}")
    check("memory stayed above the guard's stop level (12 GB) throughout", mem_min > 12288, str(mem_min))
    logp = Path(args.log)
    text = logp.read_text(errors="replace") if logp.exists() else ""
    check("the log records both swaps (swap_building, swap_done) and no swap_failed", text.count('"event":"swap_done"') == 2 and text.count('"event":"swap_building"') == 2 and '"event":"swap_failed"' not in text,
          f"done={text.count('swap_done')} building={text.count('swap_building')}")

    head("hotswap 2: the run actions enqueue through ops.enqueue (scratch database)")
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "backtest.market", "params": {"origin": "2026-03-01"}})
    b = jbody(data) or {}
    errs = validate("job-accepted.schema.json", b)
    check("POST /m/ops/jobs answers 202 with a job-accepted body that matches the contract schema", st == 202 and not errs and b.get("kind") == "backtest.market" and b.get("queue") == "batch", f"http {st} {errs[:2]} {str(b)[:200]}")
    check("202 carries Location and Retry-After", hd.get("location") == b.get("status_url") and hd.get("retry-after") == str(b.get("retry_after_s")), str(hd.get("location")))
    st2, hd2, data2, rid2 = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "backtest.market", "params": {"origin": "2026-03-01"}})
    check("the same request again shares the one job (dedupe key)", st2 == 202 and (jbody(data2) or {}).get("job_id") == b.get("job_id"))
    st3, hd3, data3, rid3 = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "backtest.market", "params": {"origin": "2026-04-01"}})
    check("different parameters make a different job", st3 == 202 and (jbody(data3) or {}).get("job_id") != b.get("job_id"))
    jid = int(str(b.get("job_id", "j0"))[1:])
    row = sql(f"select kind, queue, status, requested_by, request_id, dedupe_key from ops.job where id = {jid}")
    check("the row is in ops.job: kind, queue batch, queued, requested_by user:7, the request id", row.startswith("backtest.market|batch|queued|user:7|") and rid in row, row)
    n_jobs = sql("select count(*) from ops.job")
    st, hd, data, rid = call("/m/ops/promote", "superadmin", "POST", body={"snapshot_set_id": other, "note": "p26 scratch test"})
    pb = jbody(data) or {}
    check("POST /m/ops/promote enqueues registry.promote on the batch queue (202, schema valid)", st == 202 and pb.get("kind") == "registry.promote" and pb.get("queue") == "batch" and not validate("job-accepted.schema.json", pb), f"http {st} {str(pb)[:200]}")
    pj = int(str(pb.get("job_id", "j0"))[1:])
    row = sql(f"select dedupe_key, payload::text from ops.job where id = {pj}")
    check("its dedupe key is registry.promote:<set id> and the payload names the set, the expected serving set and the note", row.startswith(f"registry.promote:{other}|") and f'"snapshot_set_id": {other}' in row and "p26 scratch test" in row, row)
    st, hd, data, rid = call("/m/ops/rollback", "superadmin", "POST")
    rb = jbody(data) or {}
    check("POST /m/ops/rollback enqueues registry.rollback (the scratch pointer has a previous set after the flips)", st == 202 and rb.get("kind") == "registry.rollback" and not validate("job-accepted.schema.json", rb), f"http {st} {str(rb)[:200]}")
    st, hd, data, rid = call("/m/ops/jobs", "superadmin", "POST", body={"kind": "gpu.fit"})
    envelope_ok(st, data, rid, 422, "validation_failed", "a gpu kind is refused (the API role may enqueue estimate and batch only)")
    st, hd, data, rid = call("/m/ops/runs?limit=5", "admin")
    check("/m/ops/runs works on the scratch database", st == 200)
    print(f"   scratch ops.job rows: {n_jobs}")
    return 1 if FAILS else 0


def main() -> int:
    global SIGNER
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=("early", "main", "hotswap"))
    ap.add_argument("--timeout", type=float, default=240)
    ap.add_argument("--tools", default=str(PLATFORM / "tools" / "baseline"))
    ap.add_argument("--baseline", default=str(PLATFORM / "baseline"))
    ap.add_argument("--log", default=str(PLATFORM / "logs" / "p26" / "app.log"))
    ap.add_argument("--scratch-db", default="p26_scratch")
    ap.add_argument("--pgs", default=str(PLATFORM / "tools" / "stage" / "pg-stage.sh"))
    args = ap.parse_args()
    SIGNER = Signer()
    rc = {"early": lambda: mode_early(args.timeout), "main": lambda: mode_main(args), "hotswap": lambda: mode_hotswap(args)}[args.mode]()
    print(f"\n{args.mode}: {'ALL CHECKS PASSED' if not FAILS else str(len(FAILS)) + ' CHECK(S) FAILED: ' + '; '.join(FAILS[:12])}")
    return 1 if FAILS else rc


if __name__ == "__main__":
    sys.exit(main())
