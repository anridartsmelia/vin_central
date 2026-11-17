"""The cache key K, the canonical JSON it is made of, and the code stamp. Pure: standard library only, no database, no library import.

docs/contracts/jobs-202.md section 3 says K is "a sha256 of a canonical JSON of exactly these inputs". This module is that function, and it is shared by the API
(which looks K up and enqueues under it) and by the estimate worker (which refuses a job whose inputs do not hash to the key it was given).

What goes in K, and where it goes beyond the contract's list (each addition is a REASON, recorded here and in the hand-off):

    car              the WHOLE car dict the library prices, as the resolver built it (not only the thirteen fields of the contract). The answer echoes the VIN,
                     the provenance of every field and the resolution notes; a key that left them out would hand one VIN another VIN's body.
    repair, policy   as in the contract (the max bid moves with both).
    as_of            the UTC calendar day priced (YYYY-MM-DD), as in the contract.
    lang             NOT in the contract ("Not in the key: lang"). It is here because the library composes sentences (reasons, caveats, the verdict text, the
                     max-bid explanation) in the request's language until a later library change moves them to codes plus parameters, so a hit across languages would show a Georgian
                     reader English text. The contract's own check ("the same request with a different lang is a cache hit") therefore does NOT hold yet; it becomes
                     true after that change.
    snapshot_set_id  as in the contract: a pointer flip changes every key.
    fit_version      the platform's FIT_VERSION (environment) as in the contract, joined with
    code_stamp       a hash of every source file of the demand-lab library the process imported. Until that change the library's own fit key is a source hash and the
                     contract's "FIT_VERSION is bumped by hand" has no gate behind it, so a library change that moves numbers must change K by itself.

A stale or ageless live bid never reaches K: when the car says what the bid is for (`decision_use`, set by the live-bid decision) and it is not `used` or
`final_price`, `current_bid` and its kind are removed from the car BEFORE it is hashed and priced (contract: "an ignored bid can never floor the auction draws").
The unmodified library has no such field: then the car is hashed and priced as it is.
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from typing import Any

#: bump when the shape of what is hashed changes (it changes every key)
FORMAT = 1
BID_USED = ("used", "final_price")
BID_FIELDS = ("current_bid", "current_bid_kind", "current_bid_at", "current_bid_age_h")
QUEUE = "estimate"
KIND = "price.estimate"
WARM_KIND = "vinprice.warm"
#: models.run.kind of the row an estimate worker keeps about itself (the API reads it to know whether any worker holds the champion fits: store.fits_state)
WORKER_KIND = "estimate.worker"
#: how long a cached answer lives (the key already contains the snapshot set and the code stamp, so a stale answer is never served; this only bounds the table)
CACHE_TTL_S = 14 * 86400.0
#: the one statement that writes models.estimate_cache (the estimate worker); parameters: key, snapshot_set_id, fit_version, request (jsonb), response (jsonb), ttl seconds
CACHE_UPSERT = (
    "INSERT INTO models.estimate_cache (cache_key, snapshot_set_id, fit_version, request, response, expires_at) "
    "VALUES (%s, %s, %s, %s, %s, now() + make_interval(secs => %s)) "
    "ON CONFLICT (cache_key) DO UPDATE SET snapshot_set_id = EXCLUDED.snapshot_set_id, fit_version = EXCLUDED.fit_version, request = EXCLUDED.request, "
    "response = EXCLUDED.response, created_at = now(), expires_at = EXCLUDED.expires_at, hit_count = 0, last_hit_at = NULL")
#: the user-visible job id: 'j' + ops.job.id (ops.v_jobs_api.public_id; docs/contracts/jobs-202.md section 5)
PUBLIC_PREFIX = "j"


def normalize(o: Any) -> Any:
    """A JSON-safe copy: numpy and pandas scalars become Python values, NaN and infinity become null, tuples and sets become lists, datetimes ISO strings.

    Unknown types raise TypeError: a key built from a repr() would hide a difference between two cars."""
    if o is None or isinstance(o, (bool, str)):
        return o
    if isinstance(o, int):
        return int(o)
    if isinstance(o, float):
        return float(o) if math.isfinite(o) else None
    if isinstance(o, dict):
        return {str(k): normalize(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [normalize(v) for v in o]
    if isinstance(o, (set, frozenset)):
        return sorted((normalize(v) for v in o), key=lambda v: json.dumps(v, sort_keys=True))
    if isinstance(o, Path):
        return str(o)
    iso = getattr(o, "isoformat", None)
    if callable(iso):                      # datetime, date, pandas Timestamp
        try:
            return iso()
        except (ValueError, TypeError):
            return None
    item = getattr(o, "item", None)
    if callable(item) and getattr(o, "shape", None) == ():   # numpy scalar
        return normalize(item())
    tolist = getattr(o, "tolist", None)
    if callable(tolist):                   # numpy array
        return normalize(tolist())
    raise TypeError(f"cannot put a {type(o).__name__} into a cache key")


def canonical(o: Any) -> str:
    """The canonical JSON: sorted keys, no whitespace, UTF-8 characters kept, no NaN."""
    return json.dumps(normalize(o), sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def drop_unused_bid(car: dict) -> dict:
    """The car without its live bid when the decision says the bid is not used (see the module docstring). Returns a new dict."""
    out = dict(car)
    use = out.get("decision_use")
    if use is not None and use not in BID_USED:
        for k in BID_FIELDS:
            out.pop(k, None)
    return out


def inputs(*, car: dict, as_of: str, repair: float | None, policy: dict, lang: str, snapshot_set_id: int, fit_version: str, code_stamp: str) -> dict:
    """Everything K is made of, as one normalized dict (also stored in models.estimate_cache.request)."""
    return normalize({"format": FORMAT, "car": drop_unused_bid(car), "as_of": as_of, "repair": repair, "policy": policy, "lang": lang,
                      "snapshot_set_id": int(snapshot_set_id), "fit_version": fit_version, "code_stamp": code_stamp})


def key_of(inp: dict) -> str:
    """K of an `inputs` dict: sha256 (64 hex characters) of its canonical JSON."""
    return hashlib.sha256(canonical(inp).encode("utf-8")).hexdigest()


def cache_key(**kw: Any) -> str:
    """K: the key of `inputs(**kw)`."""
    return key_of(inputs(**kw))


def dedupe_key(key: str) -> str:
    """ops.job.dedupe_key of a price job: global across kinds, so it is prefixed with the kind (ops/0002_job.sql)."""
    return f"{KIND}:{key}"


def warm_dedupe_key(snapshot_set_id: int, code_stamp: str) -> str:
    return f"{WARM_KIND}:{int(snapshot_set_id)}:{code_stamp}"


def public_job_id(job_id: int) -> str:
    return f"{PUBLIC_PREFIX}{int(job_id)}"


def status_url(job_id: int) -> str:
    return f"/api/jobs/{public_job_id(job_id)}"


def code_stamp(library_root: str | Path) -> str:
    """16 hex characters over the path and sha256 of every .py file of the demand-lab package (`<library_root>` is the directory `demandlab/`).

    More than the fit key's nine modules on purpose: over-invalidating after an unrelated library edit costs one recompute; under-invalidating serves a
    number the new code would not produce. Computed once per process (the library does not change while it runs)."""
    root = Path(library_root)
    h = hashlib.sha256()
    n = 0
    for p in sorted(root.rglob("*.py")):
        rel = p.relative_to(root).as_posix()
        if "__pycache__" in rel.split("/"):
            continue
        h.update(rel.encode() + b"\0" + hashlib.sha256(p.read_bytes()).digest())
        n += 1
    if n == 0:
        raise FileNotFoundError(f"no .py files under {root}: not the demand-lab package")
    return h.hexdigest()[:16]


def result_url(public_path: str, raw_query: str, as_of: str) -> str:
    """The original request as the browser sent it ('/api' + the public path + the query), with as_of filled in when it was absent (jobs-202.md section 4)."""
    q = raw_query or ""
    if "&as_of=" not in "&" + q:
        q = (q + "&" if q else "") + f"as_of={as_of}"
    return "/api" + public_path + "?" + q
