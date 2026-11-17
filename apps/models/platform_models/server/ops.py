"""Ops: the training monitor, the outcomes, the registry and the runs as JSON; the legacy pages rewritten for the gateway; the run actions.

Routes (docs/contracts/route-policy.json; admin and above read, superadmin runs):

    GET  /m/ops/monitor            what /api/overview of the old monitor (:8600) answered, plus `db` (models.run) and `runtime` (this process)
    GET  /m/ops/training           the old /api/training
    GET  /m/ops/outcomes/tags      the old /api/outcomes/tags
    GET  /m/ops/outcomes?tag=T     the old /api/outcomes; the library's own 202 "computing" is re-shaped into the job-accepted body (state `warming`)
    GET  /m/ops/policy             the old monitor's /api/policy
    GET  /m/ops/snapshots          the registry: serving and previous pointer, the snapshot sets with their gate results
    GET  /m/ops/runs, /runs/{id}   models.run and models.run_event
    GET  /m/ops/legacy/, /legacy/outcomes   the old monitor's two inline HTML pages, REWRITTEN at serve time (see rewrite_page)
    POST /m/ops/jobs, /promote, /rollback enqueue a batch job through ops.enqueue (always 202; the batch worker runs it)

The old monitor is a separate process that has the property that it survives the API being down. Nest's /api/ops/overview carries that
property now; the routes here are the interim Python view and the source of the embedded legacy pages (the iframe at #/admin/ops).

JSON comes from the library's own functions (demandlab.monitor, unchanged) where the page needs its exact shape, and from Postgres (models.*) for the
registry and the runs. The progress log the library reads is the stage data root's checkpoints/progress.jsonl until the tailer writes the same
events into models.run_event; `db` shows both sides so the two can be compared.

REWRITING the legacy pages. They are strings inside the library (monitor.PAGE and outcomes_page.OUTCOMES_PAGE) that call root-relative URLs
(fetch('/api/overview'), '/api/outcomes/tags', '/api/policy', '/api/outcomes?tag=', nav links '/' and '/outcomes', a link to http://localhost:5173).
Served under /api/m/ops/legacy/ they would hit Nest's own /api/* instead. So each page is rewritten when it is served: the API base, the nav links
and the Demand Lab link are replaced, a <base> tag is injected, and the library file is not touched. Every substitution must find its target (the
function raises otherwise), so a library change that moves a string fails a test instead of shipping a page that calls the wrong URLs.
"""
from __future__ import annotations

import datetime as dt
import os
import re
import sys
from typing import Any

from fastapi import APIRouter, Query, Request, Response
from fastapi import Path as PathParam
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from . import hotswap, limits
from . import logging as plog
from .identity import ApiError, Identity

router = APIRouter()
#: the legacy pages live under this path as the BROWSER sees it (the gateway adds /api in front of /m)
LEGACY_BASE = "/api/m/ops/legacy/"
API_BASE = "/api/m/ops"


# ---------------------------------------------------------------------------------------------------------------- database
def _iso(v: Any) -> str | None:
    if v is None:
        return None
    if isinstance(v, dt.datetime):
        if v.tzinfo is None:
            v = v.replace(tzinfo=dt.timezone.utc)
        return v.astimezone(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    return str(v)


class _Db:
    """A short read connection as role vin_models. Postgres trouble is a 503 db_unavailable state, never a 500 trace."""

    def __enter__(self):
        try:
            self.conn = hotswap.connect(application_name="platform-models-ops")
            self.conn.execute("SET TIME ZONE 'UTC'")
        except Exception as e:  # noqa: BLE001
            raise ApiError(503, "db_unavailable", "The database is not reachable right now.", reason=type(e).__name__) from None
        return self.conn

    def __exit__(self, et, ev, tb):
        try:
            self.conn.close()
        except Exception:  # noqa: BLE001
            pass
        if et is not None and issubclass(et, Exception) and not issubclass(et, ApiError):
            name = et.__name__
            if name in ("OperationalError", "InterfaceError", "AdminShutdown", "CrashShutdown", "ConnectionTimeout"):
                raise ApiError(503, "db_unavailable", "The database is not reachable right now.", reason=name) from None
        return False


def _db() -> _Db:
    return _Db()


def _run_row(r: dict) -> dict:
    return {"id": r["id"], "kind": r["kind"], "label": r["label"], "status": r["status"], "job_id": r["job_id"],
            "snapshot_set_id": r["snapshot_set_id"], "params": r["params"], "summary": r["summary"], "host": r["host"], "git_sha": r["git_sha"],
            "started_at": _iso(r["started_at"]), "finished_at": _iso(r["finished_at"]), "updated_at": _iso(r["updated_at"])}


_RUN_COLS = "id, kind, label, status, job_id, snapshot_set_id, params, summary, host, git_sha, started_at, finished_at, updated_at"


# ---------------------------------------------------------------------------------------------------------------- the library's monitor
def _monitor():
    from demandlab import monitor
    return monitor


def runtime_facts() -> dict:
    h = hotswap.HOLDER
    return {"pid": os.getpid(), "python": sys.version.split()[0], "rss_mb": round(hotswap.rss_mb(), 1),
            "torch_loaded": "torch" in sys.modules, "store": h.facts(), "limits": limits.LIMITER.snapshot(),
            "mem_available_mb": hotswap.mem_available_mb(), "role": os.environ.get("VIN_PLATFORM_ROLE")}


def _db_summary() -> dict:
    """models.run in the shape the monitor shows next to the file-based view. A database problem is reported here, not raised."""
    try:
        with _db() as conn:
            rows = conn.execute(f"SELECT {_RUN_COLS} FROM models.run ORDER BY started_at DESC, id DESC LIMIT 8").fetchall()
            counts = conn.execute("SELECT status, count(*) AS n FROM models.run GROUP BY status").fetchall()
            ev = conn.execute("SELECT count(*) AS n FROM models.run_event").fetchone()
        return {"available": True, "runs": [_run_row(r) for r in rows], "by_status": {r["status"]: r["n"] for r in counts}, "events": ev["n"]}
    except ApiError as e:
        return {"available": False, "reason": e.code}


@router.get("/monitor", include_in_schema=False)
def monitor_overview():
    body = _monitor().overview()
    body["db"] = _db_summary()
    body["runtime"] = runtime_facts()
    return body


@router.get("/training", include_in_schema=False)
def training():
    return _monitor().training()


@router.get("/outcomes/tags", include_in_schema=False)
def outcome_tags():
    return _monitor().outcome_tags()


@router.get("/policy", include_in_schema=False)
def policy():
    return _monitor().policy()


@router.get("/outcomes", include_in_schema=False)
def outcomes(request: Request, tag: str | None = Query(None, max_length=80)):
    res = _monitor().outcome_doc(tag)
    status = getattr(res, "status_code", 200)
    if status == 202:
        # the library answers {"status":"computing","tag":..,"elapsed_s":..} and the page polls it; the contract wants the job-accepted shape
        ctx = request.scope.get("platform") or {}
        rid = ctx.get("rid") or plog.new_request_id()
        qs = f"?tag={tag}" if tag else ""
        body = {"status": "warming", "rid": rid, "reason_code": "outcomes_computing", "poll_after_ms": 3000, "retry_after_s": 3,
                "result_url": f"{API_BASE}/outcomes{qs}", "snapshot_set_id": hotswap.HOLDER.target.set_id if hotswap.HOLDER.target else None}
        return JSONResponse(body, status_code=202, headers={"Retry-After": "3"})
    if status == 404:
        raise ApiError(404, "not_found", "There is no scored result for that tag.", reason="outcomes tag missing")
    if status >= 500:
        plog.event("outcomes_failed", "error", tag=tag)
        raise ApiError(500, "internal_error", "The outcomes document could not be computed.", reason="library outcomes failed")
    return res


# ---------------------------------------------------------------------------------------------------------------- the registry
_GATES = ("integrity", "freshness", "rowcount", "golden", "fits_registered", "unchanged_by_measurement")


def _gate_summary(assertions: dict | None) -> dict | None:
    rep = (assertions or {}).get("promote") if isinstance(assertions, dict) else None
    if not isinstance(rep, dict):
        return None
    gates = rep.get("gates") if isinstance(rep.get("gates"), dict) else {}
    return {"gates": {g: bool((gates.get(g) or {}).get("ok")) for g in _GATES if g in gates},
            "overrides": rep.get("overrides") or [], "at": rep.get("at") or rep.get("checked_at")}


@router.get("/snapshots", include_in_schema=False)
def snapshots(limit: int = Query(20, ge=1, le=100)):
    with _db() as conn:
        ptr = {r["name"]: r for r in conn.execute("SELECT name, snapshot_set_id, note, updated_at FROM models.pointer").fetchall()}
        sets = conn.execute(
            "SELECT s.id, s.status, s.created_at, s.promoted_at, s.note, s.reference_hash, s.assertions, "
            "(SELECT label FROM models.snapshot WHERE id = s.warehouse_id) AS warehouse, "
            "(SELECT label FROM models.snapshot WHERE id = s.derived_id) AS derived, "
            "(SELECT label FROM models.snapshot WHERE id = s.central_id) AS central, "
            "(SELECT count(*) FROM models.model_version v WHERE v.snapshot_set_id = s.id) AS fits, "
            "(SELECT count(*) FROM models.model_version v WHERE v.snapshot_set_id = s.id AND v.is_champion) AS champions "
            "FROM models.snapshot_set s ORDER BY s.id DESC LIMIT %s", (limit,)).fetchall()
    return {
        "pointer": {n: {"snapshot_set_id": r["snapshot_set_id"], "note": r["note"], "updated_at": _iso(r["updated_at"])} for n, r in ptr.items()},
        "sets": [{"id": s["id"], "status": s["status"], "warehouse": s["warehouse"], "derived": s["derived"], "central": s["central"],
                  "reference_hash": s["reference_hash"], "created_at": _iso(s["created_at"]), "promoted_at": _iso(s["promoted_at"]),
                  "note": s["note"], "fits": s["fits"], "champions": s["champions"], "promote": _gate_summary(s["assertions"])} for s in sets],
        "serving_in_this_process": {"snapshot_set_id": hotswap.HOLDER.target.set_id if hotswap.HOLDER.target else None,
                                    "generation": hotswap.HOLDER.generation},
    }


@router.get("/runs", include_in_schema=False)
def runs(limit: int = Query(50, ge=1, le=200), kind: str | None = Query(None, max_length=80), status: str | None = Query(None, max_length=20)):
    where, args = [], []
    if kind:
        where.append("kind = %s")
        args.append(kind)
    if status:
        where.append("status = %s")
        args.append(status)
    sql = f"SELECT {_RUN_COLS} FROM models.run" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY started_at DESC, id DESC LIMIT %s"
    with _db() as conn:
        rows = conn.execute(sql, (*args, limit)).fetchall()
    return {"runs": [_run_row(r) for r in rows], "limit": limit}


@router.get("/runs/{run_id}", include_in_schema=False)
def run_one(run_id: int = PathParam(ge=1, le=2**62), events: int = Query(200, ge=0, le=2000)):
    with _db() as conn:
        r = conn.execute(f"SELECT {_RUN_COLS} FROM models.run WHERE id = %s", (run_id,)).fetchone()
        if r is None:
            raise ApiError(404, "not_found", "There is no such run.", reason="run id unknown")
        ev = conn.execute("SELECT id, at, level, event, data FROM models.run_event WHERE run_id = %s ORDER BY id DESC LIMIT %s", (run_id, events)).fetchall()
    return {"run": _run_row(r), "events": [{"id": e["id"], "at": _iso(e["at"]), "level": e["level"], "event": e["event"], "data": e["data"]}
                                           for e in reversed(ev)]}


# ---------------------------------------------------------------------------------------------------------------- the legacy pages, rewritten
#: (library text, replacement). Each must be found exactly `count` times, or the rewrite raises.
_COMMON: list[tuple[str, str, int]] = [
    # The old app names are screens now ('Demand Lab' -> the Market screen)
    ('Numbers for buyers are in <a id="dl" href="http://localhost:5173/">Demand Lab</a>.',
     'Numbers for buyers are on the <a id="dl" href="/#/market" target="_top">Market</a> screen.', 1),
    ("<script>try{document.getElementById('dl').href=location.protocol+'//'+location.hostname+':5173/';}catch(e){}</script>", "", 1),
    ('<meta charset="utf-8">', '<meta charset="utf-8"><base href="' + LEGACY_BASE + '">', 1),
]
_PAGES: dict[str, list[tuple[str, str, int]]] = {
    "monitor": [
        ("fetch('/api/overview'", f"fetch('{API_BASE}/monitor'", 1),
        ("demandlab — training monitor", "VIN Central — training monitor", 2),     # <title> and the page heading (final polish: no old app names)
        ('<a href="/" class="on" aria-current="page">Training</a><a href="/outcomes">Outcomes</a>',
         f'<a href="{LEGACY_BASE}" class="on" aria-current="page">Training</a><a href="{LEGACY_BASE}outcomes">Outcomes</a>', 1),
    ],
    "outcomes": [
        ("getJSON('/api/outcomes/tags')", f"getJSON('{API_BASE}/outcomes/tags')", 1),
        ("demandlab — outcomes", "VIN Central — outcomes", 2),
        ("getJSON('/api/policy')", f"getJSON('{API_BASE}/policy')", 1),
        ("getJSON('/api/outcomes?tag='", f"getJSON('{API_BASE}/outcomes?tag='", 1),
        ("history.replaceState(null,'','?tag='", f"history.replaceState(null,'','{LEGACY_BASE}outcomes?tag='", 1),
        ('<a href="/">Training</a><a href="/outcomes" class="on" aria-current="page">Outcomes</a>',
         f'<a href="{LEGACY_BASE}">Training</a><a href="{LEGACY_BASE}outcomes" class="on" aria-current="page">Outcomes</a>', 1),
    ],
}
#: a fetch or getJSON that still names a root-relative /api/ path that is not ours, or any mention of the old Demand Lab port
_LEFTOVER = re.compile(r"""(?:fetch|getJSON)\(\s*['"`]/(?!api/m/ops/)|localhost:5173|:5173/""")

CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; "
       "base-uri 'self'; form-action 'none'; frame-ancestors 'self'")

#: an inline <script> block (no src): the rewritten pages have exactly one each and no inline event handlers (final polish 2026-10-21, item 6)
_INLINE_SCRIPT = re.compile(r"<script\b(?![^>]*\bsrc\s*=)[^>]*>(.*?)</script>", re.S | re.I)
_INLINE_HANDLER = re.compile(r"""<[^>]+\son[a-z]+\s*=|javascript:""", re.I)


def csp_for(page: str) -> str:
    """The page's CSP with script-src naming the sha256 of each of its inline scripts instead of 'unsafe-inline'.

    Falls back to CSP (with 'unsafe-inline') only when the page has an inline event handler or a javascript: URL, which a hash cannot allow.
    style-src keeps 'unsafe-inline': the library pages style elements with style="..." attributes."""
    if _INLINE_HANDLER.search(page):
        return CSP
    import base64
    import hashlib
    hashes = sorted({"'sha256-" + base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode() + "'"
                     for body in _INLINE_SCRIPT.findall(page)})
    src = " ".join(hashes) if hashes else "'none'"
    return CSP.replace("script-src 'unsafe-inline'", "script-src " + src, 1)


class RewriteError(RuntimeError):
    """A library page no longer has a string this module rewrites, or still has a root-relative URL after rewriting."""


def rewrite_page(html: str, which: str) -> str:
    """The library's inline page with its API base, nav links and Demand Lab link pointed at the platform (see the module docstring)."""
    out = html
    for old, new, count in _COMMON + _PAGES[which]:
        found = out.count(old)
        if found != count:
            raise RewriteError(f"legacy page {which}: expected {count} occurrence(s) of {old[:60]!r}, found {found}")
        out = out.replace(old, new)
    left = _LEFTOVER.search(out)
    if left:
        raise RewriteError(f"legacy page {which}: a root-relative URL is left after rewriting: {out[max(0, left.start() - 20):left.end() + 40]!r}")
    return out


_REWRITTEN: dict[tuple[str, int], tuple[str, str]] = {}


def _page(which: str, html: str) -> HTMLResponse:
    key = (which, hash(html))
    hit = _REWRITTEN.get(key)
    if hit is None:
        try:
            page = rewrite_page(html, which)
        except RewriteError as e:
            plog.event("legacy_page_rewrite_failed", "error", page=which, detail=str(e)[:300])
            raise ApiError(500, "internal_error", "This page cannot be shown right now.", reason=str(e)) from None
        hit = _REWRITTEN[key] = (page, csp_for(page))
    page, csp = hit
    return HTMLResponse(page, headers={"Cache-Control": "no-store", "Content-Security-Policy": csp, "X-Frame-Options": "SAMEORIGIN",
                                       "Referrer-Policy": "same-origin"})


@router.get("/legacy/", response_class=HTMLResponse, include_in_schema=False)
@router.get("/legacy", response_class=HTMLResponse, include_in_schema=False)
def legacy_monitor():
    return _page("monitor", _monitor().index())


@router.get("/legacy/outcomes", response_class=HTMLResponse, include_in_schema=False)
def legacy_outcomes():
    return _page("outcomes", _monitor().outcomes_index())


# ---------------------------------------------------------------------------------------------------------------- run actions (POST, superadmin)
#: PROVISIONAL: the job kinds an admin may start from the Ops screen. The runner that executes them is the batch worker (platform_models/worker/runner.py), which
#: owns the final list; the batch queue is the only one the API's database role may enqueue to (ops.queue_grant: vin_models -> estimate, batch).
RUN_KINDS: dict[str, str] = {
    "backtest.market": "batch", "backtest.segment": "batch", "backtest.vinprice": "batch", "derive.chain": "batch", "vinprice.warm": "batch",
}


class JobRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str = Field(pattern=r"^[a-z][a-z0-9_.]{2,47}$")
    params: dict[str, Any] = Field(default_factory=dict)


class PromoteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    snapshot_set_id: int = Field(ge=1, le=2**62)
    note: str | None = Field(default=None, max_length=500)


def _identity(request: Request) -> Identity:
    ident = getattr(request.state, "identity", None)
    if ident is None:  # the router dependency always runs first; this is a programming error, not a user error
        raise ApiError(500, "internal_error", "Something went wrong on our side.", reason="identity missing in a guarded route")
    return ident


def _invalid(field: str, issue: str, message: str) -> ApiError:
    return ApiError(422, "validation_failed", message, details=[{"field": field, "issue": issue, "message": message}])


def _enqueue(request: Request, *, kind: str, queue: str, payload: dict, dedupe_key: str, max_attempts: int = 1) -> Response:
    from psycopg.types.json import Jsonb
    ident = _identity(request)
    rid = (request.scope.get("platform") or {}).get("rid")
    with _db() as conn:
        try:
            row = conn.execute(
                "SELECT job_id, created, status FROM ops.enqueue(%s, %s, %s, %s, %s::text[], 0, %s, NULL::timestamptz, %s, %s)",
                (kind, queue, Jsonb(payload), dedupe_key, [], max_attempts, f"user:{ident.sub}", rid)).fetchone()
        except Exception as e:  # noqa: BLE001
            if type(e).__name__ == "InsufficientPrivilege":
                plog.event("enqueue_not_granted", "error", queue=queue, kind=kind)
                raise ApiError(500, "internal_error", "Something went wrong on our side.", reason="role has no enqueue grant on the queue") from None
            raise
        ptr = conn.execute("SELECT snapshot_set_id FROM models.pointer WHERE name = 'serving'").fetchone()
    job = f"j{row['job_id']}"
    ctx = request.scope.setdefault("platform", {})
    ctx["job"] = job
    body = {"status": "pending", "rid": rid, "job_id": job, "status_url": f"/api/jobs/{job}", "kind": kind, "queue": queue, "eta_s": None,
            "queue_position": None, "poll_after_ms": 1500, "retry_after_s": 2, "result_url": f"{API_BASE}/snapshots",
            "snapshot_set_id": ptr["snapshot_set_id"] if ptr else None}
    return JSONResponse(body, status_code=202, headers={"Location": f"/api/jobs/{job}", "Retry-After": "2"})


@router.post("/jobs", include_in_schema=False)
def enqueue_job(request: Request, body: JobRequest):
    import hashlib
    import json
    queue = RUN_KINDS.get(body.kind)
    if queue is None:
        raise _invalid("kind", "unknown_kind", "That job kind is not one an admin can start from here.")
    try:
        canon = json.dumps(body.params, sort_keys=True, separators=(",", ":"))
    except (TypeError, ValueError):
        raise _invalid("params", "not_json", "The parameters must be plain JSON.") from None
    if len(body.params) > 20 or len(canon) > 4096:
        raise _invalid("params", "too_large", "The parameters are too large.")
    key = f"ops.run:{body.kind}:{hashlib.sha256(canon.encode()).hexdigest()[:16]}"
    return _enqueue(request, kind=body.kind, queue=queue, payload={"params": body.params}, dedupe_key=key)


@router.post("/promote", include_in_schema=False)
def promote(request: Request, body: PromoteRequest):
    with _db() as conn:
        s = conn.execute("SELECT id, status FROM models.snapshot_set WHERE id = %s", (body.snapshot_set_id,)).fetchone()
        ptr = {r["name"]: r["snapshot_set_id"] for r in conn.execute("SELECT name, snapshot_set_id FROM models.pointer").fetchall()}
    if s is None:
        raise _invalid("snapshot_set_id", "no_such_set", "There is no such snapshot set.")
    if s["status"] == "rejected":
        raise _invalid("snapshot_set_id", "set_rejected", "That snapshot set was rejected and cannot be promoted.")
    if ptr.get("serving") == body.snapshot_set_id:
        raise _invalid("snapshot_set_id", "already_serving", "That snapshot set is already the one being served.")
    payload = {"snapshot_set_id": body.snapshot_set_id, "expected_serving": ptr.get("serving"), "note": body.note}
    return _enqueue(request, kind="registry.promote", queue="batch", payload=payload, dedupe_key=f"registry.promote:{body.snapshot_set_id}")


@router.post("/rollback", include_in_schema=False)
def rollback(request: Request):
    with _db() as conn:
        ptr = {r["name"]: r["snapshot_set_id"] for r in conn.execute("SELECT name, snapshot_set_id FROM models.pointer").fetchall()}
    if "serving" not in ptr or "previous" not in ptr:
        raise _invalid("pointer", "nothing_to_roll_back", "There is no previous snapshot set to go back to.")
    payload = {"expected_serving": ptr["serving"], "expected_previous": ptr["previous"]}
    return _enqueue(request, kind="registry.rollback", queue="batch", payload=payload, dedupe_key="registry.rollback")
