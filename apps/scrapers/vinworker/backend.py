"""HTTP client for the backend's worker API.

The worker talks to the backend over HTTP only — no database access, no
shared filesystem. Every call carries the shared X-Worker-Token.
"""
from __future__ import annotations

from typing import Any, Optional

import requests

from .config import Settings


class BackendError(RuntimeError):
    """A worker-api call failed; message includes the backend's reason."""


class BackendClient:
    def __init__(self, cfg: Settings):
        self._base = f"{cfg.backend_url}/api"
        self._session = requests.Session()
        self._session.headers["X-Worker-Token"] = cfg.worker_token

    # ------------------------------------------------------------ low level

    def _call(self, method: str, path: str, body: Optional[dict] = None,
              timeout: int = 120) -> Any:
        try:
            r = self._session.request(method, f"{self._base}{path}", json=body, timeout=timeout)
        except requests.RequestException as e:
            raise BackendError(f"backend unreachable ({e.__class__.__name__}: {e})") from e
        if not r.ok:
            reason = ""
            try:
                msg = r.json().get("message")
                reason = ", ".join(msg) if isinstance(msg, list) else str(msg or "")
            except ValueError:
                reason = r.text[:200]
            raise BackendError(f"HTTP {r.status_code} on {path}: {reason or r.reason}")
        return r.json() if r.text else {}

    # ------------------------------------------------------------- job flow

    def claim(self, worker_id: str) -> Optional[dict]:
        """Claim the oldest pending job; None when the queue is empty."""
        job = self._call("POST", "/worker-api/claim", {"workerId": worker_id})
        return job if job and job.get("id") else None

    def mark_running(self, job_id: int, worker_id: str) -> None:
        self._call("POST", f"/worker-api/jobs/{job_id}/running", {"workerId": worker_id})

    def complete(self, job_id: int, worker_id: str, ok: bool, message: str,
                 result: Optional[dict] = None, payload: Any = None,
                 source: Optional[str] = None) -> None:
        # Payloads can be tens of MB (full CSV exports) — give ingest time.
        self._call("POST", f"/worker-api/jobs/{job_id}/complete", {
            "workerId": worker_id, "ok": ok, "message": message[:500],
            "result": result, "payload": payload, "source": source,
        }, timeout=300)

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
