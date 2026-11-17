#!/usr/bin/env python3
"""P2.7 integration checks against the RUNNING stage Python API on 127.0.0.1:8199. RUNS ON THE GPU HOST ONLY (tools/ci/P2.7.sh starts the app).

    integration.py main [--log FILE]   (app on the stage database) the Oracle fold-in end to end, on the real library and the real data:
                                       - /m/lab/vinprice (the library's own route, now resolving through the in-process shim) equals the P0.7 baseline for the 100 VINs,
                                       - /m/vin/{vin} for the same 100 VINs: contract schema, one max bid, the bid-age guard, estimate numbers equal to the baseline,
                                       - /m/vin/{vin}/profile and /prices, error states, the golden Camry, concurrency, the app log
    integration.py scratch             (app on the SCRATCH clone, rows prepared by the wrapper) fresh, stale and closed bids end to end
    integration.py down                (the wrapper has refused new connections to the scratch database) 503 db_unavailable, the rest of the app unaffected
    integration.py recover             (connections allowed again) the pool recovers without a restart

Signing: the stage Nest private key (ASSERTION_PRIVATE_KEY, with ASSERTION_KID) is read from the ENVIRONMENT of this process by the wrapper from the mode-600 file
~/platform/env/stage-api.env. It signs short-lived test assertions, never reaches the app and is never printed. Nothing here prints a token, a DSN or a key.
Exit code 0 only when every check passed. Output: one line per check, "ok:" or "FAIL:".
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures as cf
import http.client
import importlib.util
import json
import os
import re
import statistics
import sys
import time
import uuid
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization

HOME = Path.home()
PLATFORM = HOME / "platform"


def _port() -> int:
    """The port tools/ci/p27/app.sh chose (8199, or 8299 while another stage package holds 8199); written to ~/platform/run/p27-api.port."""
    try:
        return int((PLATFORM / "run" / "p27-api.port").read_text().strip())
    except (OSError, ValueError):
        return 8199


HOST, PORT = "127.0.0.1", _port()
BASELINE = Path(os.environ.get("BASELINE_DIR", PLATFORM / "baseline"))
REPO = Path(__file__).resolve().parents[4]
FAILS: list[str] = []
AS_OF = "2026-10-20"
GOLDEN_VIN = "4T1BF1FK2EU336816"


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
            sys.exit("ASSERTION_PRIVATE_KEY and ASSERTION_KID must be in the environment (tools/ci/P2.7.sh passes them from the mode-600 file)")
        self.key = serialization.load_pem_private_key(base64.b64decode(raw), None)

    def token(self, rid: str, role: str = "expert", **over) -> str:
        now = int(time.time())
        c = {"iss": "vin-nest", "aud": "vin-models", "sub": "7", "email": "p27-test@example.test", "role": role, "scopes": self.ROLE_SCOPES[role],
             "rid": rid, "iat": now, "exp": now + 60, "kid": self.kid}
        c.update(over)
        return jwt.encode(c, self.key, algorithm="ES256", headers={"kid": self.kid})


SIGNER: Signer | None = None


def call(path: str, role: str | None = "expert", *, headers=None, rid=None, timeout=180):
    """(status, response headers (lower-case dict), body bytes, rid). role=None sends no assertion."""
    rid = rid or str(uuid.uuid4())
    h = {"X-Request-Id": rid}
    if role is not None:
        h["X-Platform-Identity"] = SIGNER.token(rid, role)
    h.update(headers or {})
    c = http.client.HTTPConnection(HOST, PORT, timeout=timeout)
    try:
        c.request("GET", path, headers=h)
        r = c.getresponse()
        data = r.read()
        return r.status, {k.lower(): v for k, v in r.getheaders()}, data, rid
    finally:
        c.close()


def jbody(data: bytes):
    try:
        return json.loads(data)
    except ValueError:
        return None


def get_json(path: str, role: str | None = "expert", **kw):
    st, hd, data, rid = call(path, role, **kw)
    return st, hd, jbody(data), rid


def get_json_wait(path: str, role: str | None = "expert", *, limit_s: float = 900.0, **kw):
    """get_json, repeated at the server's own Retry-After while the answer is 202 (the fits are loading after a start). The page's polling rule, in a test."""
    t0 = time.perf_counter()
    while True:
        st, hd, body, rid = get_json(path, role, **kw)
        if st != 202 or time.perf_counter() - t0 > limit_s:
            return st, hd, body, rid
        time.sleep(max(1.0, float((body or {}).get("retry_after_s") or 3)))


def pid() -> int | None:
    try:
        return int((PLATFORM / "run" / "p27-api.pid").read_text())
    except (OSError, ValueError):
        return None


def rss_mb(p: int | None = None) -> float | None:
    p = p or pid()
    try:
        for line in Path(f"/proc/{p}/status").read_text().splitlines():
            if line.startswith("VmRSS:"):
                return round(int(line.split()[1]) / 1024.0, 1)
    except (OSError, ValueError):
        pass
    return None


# ------------------------------------------------------------------------------------------------------------------------ helpers
def load_compare():
    spec = importlib.util.spec_from_file_location("p07_compare", REPO / "tools" / "baseline" / "compare.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def diff_paths(a, b, p=""):
    from tests.vin.refcmp import paths
    return paths(a, b, p)


def schema_errors(schema_file: str, body) -> list[str]:
    from tests.server import helpers as sh
    return sh.validate(schema_file, body)


def baseline_vins() -> list[str]:
    d = BASELINE / "vins100"
    return sorted(f.stem for f in d.glob("*.json"))


def baseline(vin: str) -> tuple[bytes, dict]:
    raw = (BASELINE / "vins100" / f"{vin}.json").read_bytes()
    return raw, json.loads(raw)


def mean_p(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(round(q * (len(xs) - 1))))] if xs else None


# ------------------------------------------------------------------------------------------------------------------------ main
def mode_main(log: str | None) -> None:
    cmp = load_compare()
    vins = baseline_vins()
    check("the P0.7 baseline is on this host with 100 VINs", len(vins) == 100, str(len(vins)))
    r0 = rss_mb()

    head("0. the new routes are guarded like every other route")
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}", None)
    check("/m/vin/{vin} without an assertion is 401 assertion_missing", st == 401 and body["code"] == "assertion_missing" and body["rid"] == rid, f"{st} {body}")
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}/profile", None)
    check("/m/vin/{vin}/profile without an assertion is 401", st == 401, str(st))
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}/prices", None)
    check("/m/vin/{vin}/prices without an assertion is 401", st == 401, str(st))
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}/profile", None, headers={"X-Platform-Identity": "garbage"})
    check("a garbage assertion is 401 assertion_invalid", st == 401 and body["code"] == "assertion_invalid", f"{st} {body}")
    for role in ("expert", "admin", "superadmin"):
        st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}/profile", role)
        check(f"every role may read a profile ({role})", st == 200 and body["profile"]["vin"] == GOLDEN_VIN, str(st))

    head("0b. a cold start: the first per-car request answers 202 warming (never a verdict) and the app warms itself")
    t0 = time.perf_counter()
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}?as_of={AS_OF}&repair=500")
    cold = st == 202
    if cold:
        errs = schema_errors("job-accepted.schema.json", body)
        check("the first request answers 202 with a job-accepted body (status warming, reason fits_loading), no verdict, a Retry-After, no facts headers",
              not errs and body["status"] == "warming" and body["reason_code"] == "fits_loading" and "verdict" not in body and "retry-after" in hd and "x-snapshot-set-id" not in hd
              and body["result_url"] == f"/api/m/vin/{GOLDEN_VIN}?as_of={AS_OF}&repair=500", f"{errs[:2]} {body}")
        waited, n_poll = 0.0, 0
        while time.perf_counter() - t0 < 1200:
            time.sleep(max(1.0, float(body["retry_after_s"])))
            n_poll += 1
            st, hd, body2, rid = get_json(f"/m/vin/{GOLDEN_VIN}?as_of={AS_OF}&repair=500")
            if st == 200:
                break
            if st != 202:
                break
        check("the same request answers 200 once the fits are loaded (polled at Retry-After), the contract schema holds", st == 200 and not schema_errors("vin-answer.schema.json", body2), f"{st}")
        print(f"   RECORDED: cold start: the first per-car answer was 202 warming; the 200 came {time.perf_counter() - t0:.0f} s later after {n_poll} polls (host loaded by other stage work)", flush=True)
    else:
        print(f"   note: the app was already warm (HTTP {st}); the cold-start check ran in an earlier request", flush=True)
        check("a warm app answers the golden Camry with 200", st == 200, str(st))

    head("1. the library's own /m/lab/vinprice, resolving through the in-process shim, equals the P0.7 baseline (100 VINs, as_of 2026-10-20)")
    equal, diff_ok, bad, warming = 0, [], [], 0
    t_lab = []
    lab_body: dict[str, dict] = {}
    for i, vin in enumerate(vins, 1):
        t0 = time.perf_counter()
        st, hd, data, rid = call(f"/m/lab/vinprice?vin={vin}&as_of={AS_OF}&lang=en", "expert")
        t_lab.append(time.perf_counter() - t0)
        raw, want = baseline(vin)
        if st != 200:
            bad.append((vin, f"HTTP {st}"))
            continue
        got = jbody(data)
        lab_body[vin] = got
        if got.get("warming"):
            warming += 1
        if cmp.canon_bytes(data) == cmp.canon_bytes(raw):
            equal += 1
            continue
        d = diff_paths(json.loads(cmp.canon_bytes(raw)), json.loads(cmp.canon_bytes(data)))
        # the one change the plan makes to this route's answer: a non-car's sentence comes from the library's CAR_MAKES, not the Oracle's blacklist
        nac = (want.get("resolution") or {}).get("not_a_car_reason") or ""
        if want.get("ok") is False and nac.startswith("this is a ") and set(d) <= {"/reason", "/resolution/not_a_car_reason", "/resolution/refused"}:
            diff_ok.append(vin)
        else:
            bad.append((vin, d[:6]))
        if i % 25 == 0:
            print(f"   ... {i} of {len(vins)} VINs ({sum(t_lab):.0f} s)", flush=True)
    check(f"/m/lab/vinprice equals the baseline for {equal} VINs; {len(diff_ok)} differ only in the non-car sentence (the blacklist is gone); none else", not bad and equal + len(diff_ok) == 100,
          f"equal {equal}, sentence-only {len(diff_ok)}, bad {bad[:4]}")
    for vin, d in bad[:8]:
        print(f"      DIFF {vin}: {d}")
    check("no lab answer was 'warming' (the 60 fits on disk load inside the request)", warming == 0, str(warming))
    notes = [n for g in lab_body.values() for n in (g.get("resolution") or {}).get("notes", []) if "could not be reached" in n]
    check("not one resolution says VIN Oracle could not be reached: the shim answered every VIN", not notes, str(notes[:2]))
    by = {(g.get("resolution") or {}).get("resolved_by") for g in lab_body.values() if (g.get("resolution") or {}).get("found")}
    check("every found VIN was resolved by the shim (resolved_by 'vin-oracle', the library's label for the Oracle's answer)", by == {"vin-oracle"}, str(by))
    print(f"   RECORDED: /m/lab/vinprice over 100 VINs: first {t_lab[0]:.1f} s, median {statistics.median(t_lab):.2f} s, p95 {mean_p(t_lab, 0.95):.2f} s, max {max(t_lab):.1f} s, total {sum(t_lab):.0f} s", flush=True)

    head("2. /m/vin/{vin} for the same VINs: the contract, one max bid, the bid-age guard, estimate numbers equal to the baseline")
    answers: dict[str, dict] = {}
    stat: dict[str, int] = {}
    t_ans = []
    problems: list[str] = []
    est_equal = est_bid_diff = n_final = n_ignored = 0
    allowed_prefix = ("/car/current_bid", "/provenance/current_bid", "/targets/auction", "/deal", "/caveats", "/statuses")
    seen_diff_prefix: set[str] = set()
    for i, vin in enumerate(vins, 1):
        t0 = time.perf_counter()
        st, hd, data, rid = call(f"/m/vin/{vin}?as_of={AS_OF}", "expert")
        t_ans.append(time.perf_counter() - t0)
        stat[vin] = st
        raw, want = baseline(vin)
        b = jbody(data)
        if not want.get("ok"):
            # the baseline refused it: not in vin-central, a bad VIN, or a non-car
            res = want.get("resolution") or {}
            if res.get("found") is False:
                if st not in (404, 422):
                    problems.append(f"{vin}: the Oracle did not have it, got {st}")
            elif st != 200 or b["verdict"]["headline_code"] not in ("not_a_car", "cannot_value"):
                problems.append(f"{vin}: a refused car should answer a not_a_car or cannot_value verdict, got {st}")
            continue
        if st != 200:
            problems.append(f"{vin}: HTTP {st} {str(b)[:120]}")
            continue
        answers[vin] = b
        errs = schema_errors("vin-answer.schema.json", b)
        if errs:
            problems.append(f"{vin}: vin-answer schema {errs[:2]}")
        v, mb, lb = b["verdict"], b["max_bid"], b["verdict"]["live_bid"]
        if mb.get("ok") and v["max_bid"] != mb["data"]["max_bid"]:
            problems.append(f"{vin}: verdict max bid {v['max_bid']} != max_bid.data {mb['data']['max_bid']}")
        lab = lab_body.get(vin)
        if lab and lab.get("max_bid") is not None and mb.get("ok") and lab["max_bid"].get("max_bid") != mb["data"]["max_bid"]:
            problems.append(f"{vin}: /m/vin max bid {mb['data']['max_bid']} != /m/lab/vinprice {lab['max_bid'].get('max_bid')}")
        # The bid. Every lot of the stage copy was imported weeks ago, so nothing is FRESH (answer-contract.md section 8). A lot whose auction is past and whose bid was first
        # seen on a later UTC day is the FINAL PRICE (closed / final_price, risk lot_past): the contract uses it. Anything else is shown and ignored.
        had_bid = (want.get("car") or {}).get("current_bid")
        kinds = [r["code"] for r in v["risks"]]
        if lb["decision_use"] == "used" or lb["age_state"] == "fresh":
            problems.append(f"{vin}: a bid is fresh ({lb}); every lot of the stage copy is weeks old")
        if had_bid:
            if lb["amount_seen_usd"] != int(round(float(had_bid))):
                problems.append(f"{vin}: the bid {had_bid} is shown as {lb['amount_seen_usd']}")
            if lb["decision_use"] == "final_price":
                n_final += 1
                if not (lb["auction_state"] == "past" and lb["age_state"] == "closed" and lb["kind"] == "final" and v["current_bid"] == lb["amount_seen_usd"]
                        and "lot_past" in kinds and "current_bid" in (b["prices"].get("car") or {})):
                    problems.append(f"{vin}: a final price is used, with lot_past, and stays in the car: {lb} {kinds}")
            elif lb["decision_use"] in ("ignored_stale", "ignored_unknown_age"):
                n_ignored += 1
                if v["current_bid"] is not None or v["headroom"] is not None or not ({"bid_stale", "bid_age_unknown"} & set(kinds)) or "current_bid" in (b["prices"].get("car") or {}):
                    problems.append(f"{vin}: an ignored bid must leave no current_bid or headroom, carry bid_stale, and stay out of the car: {lb} {kinds}")
            else:
                problems.append(f"{vin}: unexpected decision for a bid: {lb}")
            if v["headline_code"] in ("bid_above_current",) or (v["headline_code"] in ("walk_away", "stop_at_limit") and lb["decision_use"] != "final_price"):
                problems.append(f"{vin}: a headline about the bid ({v['headline_code']}) on a bid that is not a used one")
        elif lb["present"]:
            problems.append(f"{vin}: a bid appeared that the baseline car does not have")
        # estimate numbers equal the baseline's
        est_new = (b["prices"] or {}).get("estimate") or {}
        d = diff_paths(json.loads(cmp.canon_bytes(raw)), json.loads(cmp.canon_bytes(json.dumps(est_new).encode())))
        if not d:
            est_equal += 1
        elif had_bid and lb["decision_use"].startswith("ignored") and all(p.startswith(allowed_prefix) for p in d):
            est_bid_diff += 1
            seen_diff_prefix |= {"/" + p.split("/")[1] + (("/" + p.split("/")[2]) if len(p.split("/")) > 2 else "") for p in d}
        else:
            problems.append(f"{vin}: estimate differs from the baseline at {d[:5]}")
        if b["meta"]["snapshot_set_id"] != int(hd["x-snapshot-set-id"]) or b["meta"]["as_of"] != AS_OF or hd["x-as-of"] != AS_OF:
            problems.append(f"{vin}: meta and headers disagree: {b['meta']['snapshot_set_id']} {hd.get('x-snapshot-set-id')} {hd.get('x-as-of')}")
        if b["asof"] != b["meta"]["data_as_of"] or b["snapshot"] != b["meta"]["snapshot"]:
            problems.append(f"{vin}: the legacy asof/snapshot differ from meta")
        if i % 25 == 0:
            print(f"   ... {i} of {len(vins)} VINs ({sum(t_ans):.0f} s)", flush=True)
    check(f"{len(answers)} VIN answers: contract schema, one max bid, the bid decision as the contract says, estimate = baseline", not problems, f"{len(problems)} problems, first: {problems[:3]}")
    for p in problems[:10]:
        print(f"      PROBLEM {p}")
    n_found = len(answers)
    print(f"   RECORDED: bids on the 94 found cars: {n_final} are a final price after a past auction (closed / final_price, used, lot_past), {n_ignored} are shown and ignored; none is fresh", flush=True)
    check(f"the estimate inside /m/vin equals the baseline byte for byte for {est_equal} VINs; {est_bid_diff} differ only where an ignored bid was taken out of the car",
          est_equal + est_bid_diff == n_found and n_found >= 90, f"equal {est_equal}, bid-only {est_bid_diff}, answers {n_found}")
    check("every bid on the stage copy is either a final price or ignored (the 94 cars: none unaccounted for)", n_final + n_ignored == sum(1 for v_ in answers if (baseline(v_)[1].get("car") or {}).get("current_bid")))
    print(f"   RECORDED: estimate paths that differ where the stale bid was removed: {sorted(seen_diff_prefix)}", flush=True)
    check("the five answers the Oracle refused are verdicts or 404/422, never a 500", all(stat[v] < 500 for v in stat), str({v: s for v, s in stat.items() if s >= 500}))
    nf = [v for v in vins if not baseline(v)[1].get("ok") and (baseline(v)[1].get("resolution") or {}).get("found") is False]
    check(f"the VINs the Oracle did not have answer 404 vin_not_found or 422 validation_failed ({len(nf)})", all(stat[v] in (404, 422) for v in nf), str({v: stat[v] for v in nf}))
    heads = {a["verdict"]["headline_code"] for a in answers.values()}
    print(f"   RECORDED: headline codes over the 94 found cars: {sorted(heads)}; every one needs a repair cost (the library holds none): that is today's behaviour", flush=True)
    dv = {json.dumps(a.get("deal_validation"), sort_keys=True) for a in answers.values()}
    check("every answer carries deal_validation not_validated: auction target, no_valid_split, 92 truth rows, 0 valid splits; the headline's own validation is validated",
          len(dv) == 1 and '"not_validated"' in next(iter(dv)) and '"n_truth": 92' in next(iter(dv)) and all(a["verdict"]["validation"]["status"] == "validated" for a in answers.values()),
          next(iter(dv)))
    print(f"   RECORDED: /m/vin/{{vin}} over 100 VINs: first {t_ans[0]:.1f} s, median {statistics.median(t_ans):.2f} s, p95 {mean_p(t_ans, 0.95):.2f} s, max {max(t_ans):.1f} s, total {sum(t_ans):.0f} s", flush=True)

    head("3. the profile and prices routes, the contract's states")
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}/profile")
    prof_ref = answers[GOLDEN_VIN]["profile"]
    check("/profile is the answer's profile member, with meta", st == 200 and body["profile"] == prof_ref and not schema_errors("meta.schema.json", body["meta"]), str(st))
    check("every claim of the profile carries observed_at", all(("observed_at" in c) for f in body["profile"]["fields"].values() for c in f["claims"]))
    check("the bid claim has a real observed_at (the attribute row's time)", any(c["observed_at"] for c in body["profile"]["fields"]["current_bid"]["claims"]) if "current_bid" in body["profile"]["fields"] else True)
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}/prices?as_of={AS_OF}")
    check("/prices is the prices member with meta and deal_validation", st == 200 and body["ok"] and body["estimate"] and body["meta"]["as_of"] == AS_OF and body["deal_validation"]["status"] == "not_validated", str(st))
    st, hd, body, rid = get_json("/m/vin/1M8GDM9AXKP042788")
    check("a VIN that vin-central does not have is 404 vin_not_found", st == 404 and body["code"] == "vin_not_found" and not schema_errors("error.schema.json", body), f"{st} {body}")
    st, hd, body, rid = get_json("/m/vin/NOTAVIN-123")
    check("a malformed VIN is 422 validation_failed", st == 422 and body["code"] == "validation_failed", f"{st} {body}")
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}?as_of=banana")
    check("as_of that is not a date is 422 as_of_invalid", st == 422 and body["code"] == "as_of_invalid", f"{st} {body}")
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}?as_of=2020-01-01")
    check("as_of inside the data is 422 as_of_before_data with params.earliest", st == 422 and body["code"] == "as_of_before_data" and re.fullmatch(r"\d{4}-\d{2}-\d{2}", body["params"]["earliest"]), f"{st} {body}")
    st, hd, body, rid = get_json(f"/m/vin/{GOLDEN_VIN}?lang=xx")
    check("a language that does not exist is 422", st == 422, str(st))

    head("4. the golden Camry: one verdict, the champion's figure with the price engine's beside it")
    st, hd, g, rid = get_json(f"/m/vin/{GOLDEN_VIN}?as_of={AS_OF}&repair=500")
    ok = st == 200 and not schema_errors("vin-answer.schema.json", g)
    check("the golden Camry with a repair cost of 500 answers 200 and satisfies the contract", ok, f"{st}")
    if ok:
        d = g["max_bid"]["data"]
        ref = d["reference"]
        print(f"   RECORDED: golden Camry, repair 500, as_of {AS_OF}: headline max bid {d['max_bid']}, price-engine reference {ref['max_bid']} (issued {ref['issued']}, delta {ref['delta_pct']} %), "
              f"before repair {d['before_repair']}, verdict {g['verdict']['headline_code']}, resale {g['verdict']['resale']}", flush=True)
        check("headline = vinprice champion basis, the reference is the engine's, validation rests on resale only",
              d["basis"] == "vinprice_champion" and ref["label_code"] == "price_engine_reference" and d["validation"]["rests_on"] == ["resale"] and d["validation"]["status"] == "validated")
        check("the verdict is the same number as the max-bid block, and it is a bid (a repair cost is known)",
              g["verdict"]["max_bid"] == d["max_bid"] and g["verdict"]["call"] == "bid" and g["verdict"]["headline_code"] in ("bid_up_to", "bid_above_current"), g["verdict"]["headline_code"])
        lbg = g["verdict"]["live_bid"]
        check("the Camry's bid is accounted for by the decision table", lbg["decision_use"] in ("final_price", "ignored_stale", "ignored_unknown_age", "none"), json.dumps(lbg))
        print(f"   RECORDED: golden Camry live_bid: {json.dumps(lbg)}", flush=True)
        bl = baseline(GOLDEN_VIN)[1]
        check("the golden Camry's before-repair figure equals the baseline's (the champion's number did not move)", d["before_repair"] == bl["max_bid"]["before_repair"], f"{d['before_repair']} vs {bl['max_bid']['before_repair']}")
        st2, _, lab, _ = get_json(f"/m/lab/vinprice?vin={GOLDEN_VIN}&as_of={AS_OF}&lang=en&repair=500")
        check("/m/lab/vinprice gives the same max bid for the same car and repair (D4: one number)", st2 == 200 and lab["max_bid"]["max_bid"] == d["max_bid"], f"{lab['max_bid'].get('max_bid')} vs {d['max_bid']}")
        check("the answer names the unit the library priced, the forecasts say why or what, the price path is the library's",
              g["match"]["unit"] and set(g["forecasts"]) == {"duration", "outlook", "volume"} and g["price_path"]["ok"], json.dumps({k: v["ok"] for k, v in g["forecasts"].items()}))
        print(f"   RECORDED: golden Camry forecasts ok: {{k: v['ok'] for k, v in g['forecasts'].items()}} -> " + json.dumps({k: v["ok"] for k, v in g["forecasts"].items()}), flush=True)
        for k, v in g["forecasts"].items():
            if not v["ok"]:
                print(f"      forecast {k} is not ok: {v['reason'][:160]}", flush=True)

    head("5. repair costs: one number from both routes, on a spread of cars")
    sample = [v for v in vins if v in answers][::9][:10]
    mism = []
    for vin in sample:
        s1, _, a, _ = get_json(f"/m/vin/{vin}?as_of={AS_OF}&repair=1500")
        s2, _, b_, _ = get_json(f"/m/lab/vinprice?vin={vin}&as_of={AS_OF}&lang=en&repair=1500")
        if s1 != 200 or s2 != 200 or a["max_bid"]["data"]["max_bid"] != b_["max_bid"]["max_bid"] or a["verdict"]["max_bid"] != a["max_bid"]["data"]["max_bid"]:
            mism.append((vin, s1, s2))
        if schema_errors("vin-answer.schema.json", a):
            mism.append((vin, "schema"))
    check(f"for {len(sample)} cars with repair 1500 the verdict, /m/vin and /m/lab/vinprice show one max bid", not mism, str(mism[:3]))
    usable = sum(1 for v in sample if (get_json(f"/m/vin/{v}?as_of={AS_OF}&repair=1500")[2]["max_bid"]["data"] or {}).get("usable"))
    print(f"   RECORDED: of {len(sample)} cars with repair 1500, {usable} have a usable max bid", flush=True)

    head("6. concurrency: the router does not serialise the light route, and the heavy class holds")
    t0 = time.perf_counter()
    with cf.ThreadPoolExecutor(8) as ex:
        res = list(ex.map(lambda v: call(f"/m/vin/{v}/profile", "expert")[0], list(answers)[:8]))
    check("8 concurrent profile lookups are all 200", res == [200] * 8, str(res))
    print(f"   RECORDED: 8 concurrent profile lookups in {time.perf_counter() - t0:.2f} s", flush=True)
    four = list(answers)[20:24]
    with cf.ThreadPoolExecutor(4) as ex:
        res = list(ex.map(lambda v: call(f"/m/vin/{v}?as_of={AS_OF}", "expert")[0], four))
    check("4 concurrent answers (the heavy class limit) are all 200", res == [200] * 4, str(res))
    with cf.ThreadPoolExecutor(10) as ex:
        res = list(ex.map(lambda v: call(f"/m/vin/{v}?as_of={AS_OF}", "expert")[0], list(answers)[30:40]))
    check("10 concurrent answers are 200, 429 route_class_full or 503 busy: never a 5xx trace or a hang", set(res) <= {200, 429, 503}, str(res))
    print(f"   RECORDED: 10 concurrent answers: {sorted(set(res))} (counts {dict((s, res.count(s)) for s in set(res))})", flush=True)
    lat = []
    for v in list(answers)[:30]:
        t = time.perf_counter()
        call(f"/m/vin/{v}/profile", "expert")
        lat.append((time.perf_counter() - t) * 1000)
    print(f"   RECORDED: /m/vin/{{vin}}/profile latency over 30 VINs: p50 {mean_p(lat, 0.5):.1f} ms, p95 {mean_p(lat, 0.95):.1f} ms (target for a light route 150 ms)", flush=True)
    check("the profile route stays under the light-route target at p95", mean_p(lat, 0.95) < 150, f"{mean_p(lat, 0.95):.1f} ms")

    head("7. the app log")
    if log and Path(log).exists():
        text = Path(log).read_text(errors="replace")
        check("no error-level line in the app log", '"level":"error"' not in text, str([l[:200] for l in text.splitlines() if '"level":"error"' in l][:2]))
        leaked = [v for v in vins[:40] if v in text]
        check("no VIN appears in the app log (the route template is logged, never the path)", not leaked, str(leaked[:3]))
        check("no 'could not be reached' and no 'Connection refused' in the app log (nothing tried an Oracle)", "Connection refused" not in text and "could not be reached" not in text and "ECONNREFUSED" not in text, "")
        check("the request lines name the route template", '"route":"/m/vin/{vin}"' in text and '"route":"/m/vin/{vin}/profile"' in text)
    print(f"   RECORDED: RSS of the app {r0} MB before this run, {rss_mb()} MB after", flush=True)


# ------------------------------------------------------------------------------------------------------------------------ scratch
def scratch_vins() -> dict[str, str]:
    p = Path(os.environ.get("P27_SCRATCH_VINS", PLATFORM / "scratch" / "p27" / "scratch-vins.json"))
    return json.loads(p.read_text())


def mode_scratch() -> None:
    v = scratch_vins()
    head("S. bids of every age, end to end, on a clone of the stage database prepared by the wrapper")
    # fresh: observed an hour ago, auction tomorrow, $100
    st, hd, a, rid = get_json_wait(f"/m/vin/{v['fresh']}?as_of={AS_OF}&repair=0")        # the app was just started: the first answer may be 202 warming
    ok = st == 200
    check("fresh bid: 200", ok, f"{st} {str(a)[:200]}")
    if ok:
        lb, vd = a["verdict"]["live_bid"], a["verdict"]
        check("fresh bid: schema ok", not schema_errors("vin-answer.schema.json", a), str(schema_errors("vin-answer.schema.json", a)[:2]))
        check("fresh bid: age_state fresh, decision used, auction upcoming, the amount is the one we set",
              (lb["age_state"], lb["decision_use"], lb["auction_state"], lb["amount_seen_usd"], lb["kind"]) == ("fresh", "used", "upcoming", 100, "live"), json.dumps(lb))
        m = a["max_bid"]["data"]["max_bid"]
        check("fresh bid: the headline uses it: bid_above_current with headroom = max bid - bid",
              vd["headline_code"] == "bid_above_current" and vd["current_bid"] == 100 and vd["headroom"] == m - 100, f"{vd['headline_code']} {vd['current_bid']} {vd['headroom']} max {m}")
        check("fresh bid: it reached the library's car (the deal's floor)", (a["prices"]["car"] or {}).get("current_bid") == 100.0, str((a["prices"]["car"] or {}).get("current_bid")))
        check("fresh bid: no bid risk", not [r for r in vd["risks"] if r["code"] in ("bid_stale", "bid_age_unknown", "lot_past")])
    # stale: observed two days ago, $99,999
    st, hd, a, rid = get_json(f"/m/vin/{v['stale']}?as_of={AS_OF}&repair=0")
    check("stale bid: 200", st == 200, f"{st}")
    if st == 200:
        lb, vd = a["verdict"]["live_bid"], a["verdict"]
        check("stale bid: shown (amount_seen 99,999), not used (stale, ignored_stale)", (lb["amount_seen_usd"], lb["age_state"], lb["decision_use"]) == (99999, "stale", "ignored_stale") and lb["age_s"] > 40 * 3600, json.dumps(lb))
        check("stale bid: never walk away, no headroom, bid_up_to with the bid_stale risk",
              vd["headline_code"] == "bid_up_to" and vd["current_bid"] is None and vd["headroom"] is None and "bid_stale" in [r["code"] for r in vd["risks"]], f"{vd['headline_code']} {vd['current_bid']}")
        check("stale bid: it did not reach the library's car", "current_bid" not in (a["prices"]["car"] or {}), str((a["prices"]["car"] or {}).get("current_bid")))
        check("stale bid: schema ok", not schema_errors("vin-answer.schema.json", a))
        st2, _, lab, _ = get_json(f"/m/lab/vinprice?vin={v['stale']}&as_of={AS_OF}&lang=en&repair=0")
        print(f"   RECORDED: the unchanged lab route still hands the library the stale bid ({(lab.get('car') or {}).get('current_bid')}); the guard is /m/vin's until P3.1's one function", flush=True)
    # closed: the auction was yesterday, the bid was seen today, $99,999
    st, hd, a, rid = get_json(f"/m/vin/{v['closed']}?as_of={AS_OF}&repair=0")
    check("closed lot: 200", st == 200, f"{st}")
    if st == 200:
        lb, vd = a["verdict"]["live_bid"], a["verdict"]
        check("closed lot: the bid seen after the auction day is the final (sold) price, shown and not used (D13: stale / ignored_stale / past / final)",
              (lb["age_state"], lb["decision_use"], lb["auction_state"], lb["kind"]) == ("stale", "ignored_stale", "past", "final"), json.dumps(lb))
        check("closed lot: the lot_past risk says the auction has ended", "lot_past" in [r["code"] for r in vd["risks"]])
        check("closed lot: the final price never drives the headline (no walk_away) and the schema holds",
              vd["headline_code"] not in ("walk_away", "stop_at_limit", "bid_above_current") and vd["current_bid"] is None
              and not schema_errors("vin-answer.schema.json", a), f"{vd['headline_code']}")
    # seen mid-sale: the auction was yesterday, the bid was seen on that day after it began
    st, hd, a, rid = get_json(f"/m/vin/{v['midsale']}?as_of={AS_OF}&repair=0")
    check("a bid seen on the auction day after it began is not used, however recent: 200", st == 200, f"{st}")
    if st == 200:
        lb, vd = a["verdict"]["live_bid"], a["verdict"]
        check("mid-sale bid: ignored_stale, never walk away, lot_past says the auction ended",
              (lb["decision_use"], lb["auction_state"]) == ("ignored_stale", "past") and vd["headline_code"] == "bid_up_to" and "lot_past" in [r["code"] for r in vd["risks"]], json.dumps(lb))
    st, hd, a, rid = get_json(f"/m/vin/{v['stale']}/profile")
    check("the profile of the stale-bid car shows the bid claim with its observed_at", st == 200 and a["profile"]["fields"]["current_bid"]["claims"][0]["observed_at"], str(st))


def mode_down() -> None:
    v = scratch_vins()
    head("D. Postgres refuses connections: a state, not a trace")
    t0 = time.perf_counter()
    for path in (f"/m/vin/{v['fresh']}?as_of={AS_OF}", f"/m/vin/{v['fresh']}/profile", f"/m/vin/{v['fresh']}/prices?as_of={AS_OF}"):
        st, hd, body, rid = get_json(path)
        check(f"{path.split('?')[0].replace(v['fresh'], '{vin}')} answers 503 db_unavailable with the one error body",
              st == 503 and body.get("code") == "db_unavailable" and body.get("rid") == rid and not schema_errors("error.schema.json", body), f"{st} {str(body)[:200]}")
        check("   and says nothing about the host, the role or a trace", not any(w in json.dumps(body) for w in ("127.0.0.1", "vin_models", "Traceback", "psycopg", "p27_scratch")))
    print(f"   RECORDED: three 503s in {time.perf_counter() - t0:.1f} s", flush=True)
    st, hd, body, rid = get_json("/m/lab/meta")
    check("a route that needs no database (the lab's meta, from the store in memory) still answers 200", st == 200, str(st))
    st, hd, data, rid = call("/readyz", None)
    check("/readyz stays 200 (the store is in memory)", st == 200, str(st))
    st, hd, body, rid = get_json(f"/m/lab/vinprice?vin={v['fresh']}&as_of={AS_OF}&lang=en&repair=0")
    notes = " ".join((body.get("resolution") or {}).get("notes", [])) if st == 200 else ""
    check("the library's own /m/lab/vinprice does not 500 either: it answers from its frozen snapshot and says so, as it does when the Oracle is down", st == 200 and "could not be reached" in notes, f"{st} {notes[:160]}")


def mode_recover() -> None:
    v = scratch_vins()
    head("R. connections allowed again: the pool recovers without a restart")
    ok = False
    for _ in range(20):
        st, hd, a, rid = get_json(f"/m/vin/{v['fresh']}/profile")
        if st == 200:
            ok = True
            break
        time.sleep(1)
    check("the profile route answers 200 again", ok, str(st))
    st, hd, a, rid = get_json_wait(f"/m/vin/{v['fresh']}?as_of={AS_OF}&repair=0")
    check("and so does the full answer, with the fresh bid used", st == 200 and a["verdict"]["live_bid"]["decision_use"] == "used", str(st))


def main() -> int:
    global SIGNER
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["main", "scratch", "down", "recover"])
    ap.add_argument("--log")
    a = ap.parse_args()
    SIGNER = Signer()
    st, _, data, _ = call("/readyz", None, timeout=10)
    if st != 200:
        sys.exit(f"the app is not ready (/readyz {st}); start it with tools/ci/p27/app.sh start")
    {"main": lambda: mode_main(a.log), "scratch": mode_scratch, "down": mode_down, "recover": mode_recover}[a.mode]()
    print(f"\n{a.mode}: {'FAILED: ' + ', '.join(FAILS[:6]) if FAILS else 'all checks passed'}")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
