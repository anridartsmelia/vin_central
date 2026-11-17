"""A fake backend that speaks the worker-api contract of vinworker/CAPABILITIES.md.

Not a mock of the client: a small HTTP server on 127.0.0.1 (ephemeral port) that behaves like the P2.4 claim path:

  * claim hands a job only to a worker whose advertised capabilities CONTAIN the job's (job.capabilities <@ worker's,
    the same subset test as ops.claim); `enforce_capabilities=False` turns it into the legacy "oldest pending job"
    claim, to prove the worker refuses on its own;
  * a claim grants a lease (token, expiry); heartbeat extends it, 409 lease_lost when it is not the holder's,
    `cancelRequested` after cancel(); complete and release need the token;
  * `leases=False` behaves like the old backend: no lease fields, no heartbeat or release route (404);
  * credentials: X-Service-Token must be in `tokens`; X-Worker-Token only when `legacy_token` is set.

It records every request (method, path, which credential header was present, body) so tests can assert on what the
client actually sent. Token values are never stored in the log, only the header NAME that carried them.
"""
from __future__ import annotations

import json
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Dict, List, Optional


class FakeGateway:
    def __init__(self, tokens=("service-token",), legacy_token: Optional[str] = None,
                 enforce_capabilities: bool = True, leases: bool = True, lease_seconds: int = 900):
        self.tokens = set(tokens)
        self.legacy_token = legacy_token
        self.enforce_capabilities = enforce_capabilities
        self.leases = leases
        self.lease_seconds = lease_seconds
        self.jobs: Dict[int, dict] = {}
        self.log: List[dict] = []
        self.claims: List[dict] = []     # one entry per claim call: worker, capabilities, job (id or None)
        self._next = 1
        self._lock = threading.Lock()
        self._server: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None

    # ------------------------------------------------------------------ lifecycle
    def start(self) -> "FakeGateway":
        gw = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):  # silence
                pass

            def _send(self, status: int, body) -> None:
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _serve(self, method: str) -> None:
                n = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(n) if n else b""
                try:
                    body = json.loads(raw) if raw else {}
                except ValueError:
                    body = {}
                status, out = gw._handle(method, self.path, dict(self.headers), body)
                self._send(status, out)

            def do_GET(self):
                self._serve("GET")

            def do_POST(self):
                self._serve("POST")

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    @property
    def url(self) -> str:
        assert self._server is not None
        return f"http://127.0.0.1:{self._server.server_address[1]}"

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()
            self._server = None

    # ------------------------------------------------------------------ test hooks
    def add_job(self, source: str, args: Optional[dict] = None, capabilities: Optional[List[str]] = None) -> int:
        with self._lock:
            jid = self._next
            self._next += 1
            if capabilities is None:
                capabilities = ["scrape." + source] + (["office-vpn"] if source == "autohelperbot" else [])
            self.jobs[jid] = {"id": jid, "source": source, "args": args or {}, "status": "pending",
                              "capabilities": capabilities, "worker": None, "token": None, "expires": 0.0,
                              "attempts": 0, "cancel": False, "heartbeats": 0, "result": None, "message": None}
            return jid

    def cancel(self, jid: int) -> None:
        self.jobs[jid]["cancel"] = True

    def steal(self, jid: int) -> None:
        """Another worker took the job over: the holder's token stops being valid."""
        self.jobs[jid]["token"] = str(uuid.uuid4())

    def expire(self, jid: int) -> None:
        self.jobs[jid]["expires"] = time.time() - 1

    def status(self, jid: int) -> str:
        return self.jobs[jid]["status"]

    def requests_to(self, suffix: str) -> List[dict]:
        return [r for r in self.log if r["path"].endswith(suffix)]

    # ------------------------------------------------------------------ the server
    def _auth(self, headers: dict) -> Optional[str]:
        h = {k.lower(): v for k, v in headers.items()}
        if "x-service-token" in h:
            return "service" if h["x-service-token"] in self.tokens else None
        if "x-worker-token" in h and self.legacy_token:
            return "legacy" if h["x-worker-token"] == self.legacy_token else None
        return None

    def _handle(self, method: str, path: str, headers: dict, body: dict):
        h = {k.lower() for k in headers}
        creds = [n for n in ("x-service-token", "x-worker-token") if n in h]
        with self._lock:
            self.log.append({"method": method, "path": path.split("?")[0], "creds": creds, "body": body})
            if path.startswith("/api/health/"):
                return 200, {"status": "ok"}
            if self._auth(headers) is None:
                return 401, {"statusCode": 401, "code": "service_token_invalid", "message": "Invalid token."}
            p = path.split("?")[0]
            if method == "GET" and p == "/api/worker-api/jobs":
                return 200, [self._public(j) for j in self.jobs.values()]
            if method == "GET" and p == "/api/worker-api/known/myauto":
                return 200, {"knownIds": []}
            if method == "POST" and p == "/api/worker-api/claim":
                return 200, self._claim(body)
            parts = p.strip("/").split("/")          # api worker-api jobs <id> <verb>
            if method == "POST" and len(parts) == 5 and parts[:3] == ["api", "worker-api", "jobs"] and parts[3].isdigit():
                return self._job_verb(int(parts[3]), parts[4], body)
            return 404, {"statusCode": 404, "code": "not_found", "message": f"Cannot {method} {p}"}

    @staticmethod
    def _public(j: dict) -> dict:
        return {"id": j["id"], "source": j["source"], "status": j["status"], "triggerType": "manual",
                "requestedBy": None, "result": j["result"], "message": j["message"], "finishedAt": None}

    def _claim(self, body: dict):
        worker = body.get("workerId") or "unknown"
        caps = set(body.get("capabilities") or [])
        now = time.time()
        chosen = None
        for j in sorted(self.jobs.values(), key=lambda x: x["id"]):
            takeable = j["status"] == "pending" or (self.leases and j["status"] == "running" and j["expires"] < now)
            if not takeable or j["cancel"]:
                continue
            if self.enforce_capabilities and not set(j["capabilities"]) <= caps:
                continue
            chosen = j
            break
        self.claims.append({"worker": worker, "capabilities": sorted(caps), "job": chosen["id"] if chosen else None})
        if not chosen:
            return {"job": None}
        chosen["attempts"] += 1
        chosen["worker"] = worker
        if self.leases:
            chosen["status"] = "running"
            chosen["token"] = str(uuid.uuid4())
            chosen["expires"] = now + int(body.get("leaseSeconds") or self.lease_seconds)
            return {"id": chosen["id"], "source": chosen["source"], "args": chosen["args"],
                    "capabilities": chosen["capabilities"], "status": "running", "attempts": chosen["attempts"],
                    "leaseToken": chosen["token"], "leaseSeconds": int(body.get("leaseSeconds") or self.lease_seconds),
                    "leaseExpiresAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(chosen["expires"]))}
        chosen["status"] = "claimed"
        return {"id": chosen["id"], "source": chosen["source"], "args": chosen["args"], "status": "claimed"}

    def _job_verb(self, jid: int, verb: str, body: dict):
        j = self.jobs.get(jid)
        if j is None:
            return 404, {"statusCode": 404, "code": "job_not_found", "message": "no such job"}
        if verb in ("heartbeat", "release") and not self.leases:
            return 404, {"statusCode": 404, "message": f"Cannot POST /api/worker-api/jobs/{jid}/{verb}"}
        if self.leases and verb in ("heartbeat", "release", "complete"):
            if body.get("leaseToken") != j["token"] or j["status"] != "running":
                return 409, {"statusCode": 409, "code": "lease_lost", "message": "the lease is not held by this worker"}
        if verb == "running":
            return 200, self._public(j)
        if verb == "heartbeat":
            j["heartbeats"] += 1
            if j["cancel"]:
                return 200, {"ok": False, "cancelRequested": True}
            j["expires"] = time.time() + int(body.get("extendSeconds") or self.lease_seconds)
            return 200, {"ok": True, "cancelRequested": False,
                         "leaseExpiresAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(j["expires"]))}
        if verb == "release":
            j["status"] = "pending"
            j["token"] = None
            j["worker"] = None
            return 200, {"ok": True}
        if verb == "complete":
            j["status"] = "success" if body.get("ok") else "error"
            j["result"] = body.get("result")
            j["message"] = body.get("message")
            j["payload_present"] = body.get("payload") is not None
            return 200, self._public(j)
        return 404, {"statusCode": 404, "code": "not_found", "message": "unknown verb"}
