"""HTTP client for the backend's worker API.

The worker talks to the backend over HTTP only — no database access, no
shared filesystem. Every call carries ONE credential:

  * X-Service-Token  the scoped token of client class `worker-scrape` (scope worker:claim). Preferred.
  * X-Worker-Token   the old shared token, only when no service token is configured; the backend accepts it
                     only while WORKER_TOKEN_LEGACY is true.

Wire contract (what the backend's job queue implements, and the tests' fake gateway): vinworker/CAPABILITIES.md.
"""
from __future__ import annotations

from typing import Any, Iterable, Optional

import requests

from .config import Settings

# Codes (error body `code`) and statuses that mean "the lease this worker held is gone".
LEASE_LOST_CODES = frozenset({"lease_lost", "lease_expired", "lease_mismatch", "job_not_found"})


class BackendError(RuntimeError):
    """A worker-api call failed; message includes the backend's reason (never a header or a token)."""

    def __init__(self, message: str, status: Optional[int] = None, code: Optional[str] = None):
        super().__init__(message)
        self.status = status
        self.code = code

    @property
    def lease_lost(self) -> bool:
        """The backend says this worker no longer holds the job (409 / 410, or a lease_* code, or the job is gone)."""
        return self.status in (409, 410) or self.code in LEASE_LOST_CODES

    @property
    def unsupported(self) -> bool:
        """The route does not exist on this backend (an old one): 404 / 405 / 501 that is not 'job gone'."""
        return self.status in (404, 405, 501) and not self.lease_lost


def _reason(r: requests.Response) -> "tuple[str, Optional[str]]":
    """(message, code) from an error response. Handles the platform body {statusCode,error,message,code,...}
    and the legacy Nest body {statusCode,message,error}."""
    code: Optional[str] = None
    try:
        body = r.json()
    except ValueError:
        return r.text[:200], None
    if not isinstance(body, dict):
        return str(body)[:200], None
    code = body.get("code") if isinstance(body.get("code"), str) else None
    msg = body.get("message")
    text = ", ".join(str(m) for m in msg) if isinstance(msg, list) else str(msg or "")
    return text, code


class BackendClient:
    def __init__(self, cfg: Settings):
        self._base = f"{cfg.backend_url}/api"
        self._session = requests.Session()
        if cfg.service_token:
            self._session.headers["X-Service-Token"] = cfg.service_token
        elif cfg.worker_token:
            self._session.headers["X-Worker-Token"] = cfg.worker_token

    # ------------------------------------------------------------ low level

    def _call(self, method: str, path: str, body: Optional[dict] = None,
              timeout: int = 120) -> Any:
        try:
            r = self._session.request(method, f"{self._base}{path}", json=body, timeout=timeout)
        except requests.RequestException as e:
            raise BackendError(f"backend unreachable ({e.__class__.__name__}: {e})") from e
        if not r.ok:
            reason, code = _reason(r)
            raise BackendError(f"HTTP {r.status_code} on {path}: {reason or r.reason}", r.status_code, code)
        try:
            return r.json() if r.text else {}
        except ValueError as e:
            raise BackendError(f"unreadable answer on {path} (HTTP {r.status_code})", r.status_code) from e

    # ------------------------------------------------------------- job flow

    def claim(self, worker_id: str, capabilities: Iterable[str] = (), lease_seconds: Optional[int] = None,
              queue: Optional[str] = None) -> Optional[dict]:
        """Claim the next job this worker is eligible for; None when there is none.

        Sends workerId and the capabilities the worker advertises. An empty claim still tells the backend the
        worker is alive and what it can do (that is its idle heartbeat).
        """
        body: dict = {"workerId": worker_id, "capabilities": sorted(set(capabilities))}
        if lease_seconds:
            body["leaseSeconds"] = int(lease_seconds)
        if queue:
            body["queue"] = queue
        job = self._call("POST", "/worker-api/claim", body)
        return job if job and job.get("id") else None

    def mark_running(self, job_id: int, worker_id: str, lease_token: Optional[str] = None) -> None:
        body: dict = {"workerId": worker_id}
        if lease_token:
            body["leaseToken"] = lease_token
        self._call("POST", f"/worker-api/jobs/{job_id}/running", body)

    def heartbeat(self, job_id: int, worker_id: str, lease_token: str, extend_seconds: int,
                  progress: Optional[dict] = None) -> dict:
        """Extend the lease. Answer: {ok, cancelRequested, leaseExpiresAt}. 409/410 = the lease is lost."""
        body: dict = {"workerId": worker_id, "leaseToken": lease_token, "extendSeconds": int(extend_seconds)}
        if progress:
            body["progress"] = progress
        out = self._call("POST", f"/worker-api/jobs/{job_id}/heartbeat", body, timeout=20)
        return out if isinstance(out, dict) else {}

    def release(self, job_id: int, worker_id: str, lease_token: Optional[str], reason: str) -> bool:
        """Give a claimed job back unrun (the worker lacks a capability it needs). Best effort: an old backend
        has no such route, in which case the lease simply runs out. Returns True when the backend took it back."""
        body: dict = {"workerId": worker_id, "reason": reason[:200]}
        if lease_token:
            body["leaseToken"] = lease_token
        try:
            self._call("POST", f"/worker-api/jobs/{job_id}/release", body, timeout=20)
            return True
        except BackendError:
            return False

    def complete(self, job_id: int, worker_id: str, ok: bool, message: str,
                 result: Optional[dict] = None, payload: Any = None,
                 source: Optional[str] = None, lease_token: Optional[str] = None) -> None:
        # Payloads can be tens of MB (full CSV exports) — give ingest time.
        body: dict = {
            "workerId": worker_id, "ok": ok, "message": message[:500],
            "result": result, "payload": payload, "source": source,
        }
        if lease_token:
            body["leaseToken"] = lease_token
        self._call("POST", f"/worker-api/jobs/{job_id}/complete", body, timeout=300)

    # -------------------------------------------------------- CLI utilities

    def enqueue(self, source: str, args: dict, requested_by: str) -> dict:
        return self._call("POST", "/worker-api/enqueue",
                          {"source": source, "args": args, "requestedBy": requested_by})

    def jobs(self, limit: int = 20) -> list:
        return self._call("GET", f"/worker-api/jobs?limit={limit}")

    def known_ids(self, source: str) -> list:
        """Ids the backend already stores (early-stop hint for incremental scrapes)."""
        return self._call("GET", f"/worker-api/known/{source}").get("knownIds", [])

    def healthy(self) -> bool:
        try:
            self._call("GET", "/health/ready", timeout=10)
            return True
        except BackendError:
            return False
