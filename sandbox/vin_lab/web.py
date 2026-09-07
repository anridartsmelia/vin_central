#!/usr/bin/env python
"""vin-lab web — a browser front end for the sandbox.

    ./web.sh                 then open http://localhost:8800

Runs each analysis on a background thread and streams progress to the page by
polling, because a full run takes a minute or two. Deliberately dependency-free
(stdlib http.server): this is a testing harness, and everything it proves out
graduates into the real backend + frontend afterwards.
"""
from __future__ import annotations

import json
import mimetypes
import sys
import threading
import traceback
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))

from vinlab.claude import ClaudeClient          # noqa: E402
from vinlab.config import Settings              # noqa: E402
from vinlab.media import carfax_markdown, fetch_photos  # noqa: E402
from vinlab.profile import gather               # noqa: E402
from vinlab.render import damage_md, guarantee_md, usage_md  # noqa: E402
from vinlab.reports import assess_damage, assess_guarantee   # noqa: E402
from vinlab import pdf as pdfgen                             # noqa: E402
from vinlab import store                                     # noqa: E402

HERE = Path(__file__).resolve().parent
PORT = 8800


@dataclass
class Job:
    id: str
    vin: str
    state: str = "running"          # running | done | error
    steps: list[dict] = field(default_factory=list)
    vehicle: str = ""
    coverage: str = ""
    guarantee: dict | None = None
    damage: dict | None = None
    photos: list[str] = field(default_factory=list)
    usage: dict | None = None
    run_id: str = ""
    error: str = ""

    def step(self, label: str, detail: str = "", state: str = "done") -> None:
        self.steps.append({"label": label, "detail": detail, "state": state})


JOBS: dict[str, Job] = {}


def run_job(job: Job, cfg: Settings) -> None:
    try:
        p = gather(job.vin, cfg.database_url)
        if not any(s.present for s in p.sources):
            job.state, job.error = "error", "No data for this VIN."
            return
        job.vehicle, job.coverage = p.name, p.coverage()
        job.step("Sources gathered", p.coverage())

        p.carfax_markdown, note = carfax_markdown(p.carfax_ref)
        job.step("CarFax", note)

        claude = ClaudeClient(cfg)

        job.step("Guarantee assessment", f"{cfg.model}, effort={cfg.effort}", "running")
        g = assess_guarantee(claude, p)
        job.steps[-1] = {"label": "Guarantee assessment",
                         "detail": g.verdict.value, "state": "done"}
        job.guarantee = g.model_dump(mode="json")
        out, job.run_id = store.new_run_dir(cfg.out_dir, job.vin)
        (out / "guarantee.md").write_text(guarantee_md(p, g, cfg.model))

        job.step("Photos", f"downloading up to {cfg.max_images}", "running")
        photos, notes = fetch_photos(p.photo_urls, cfg.max_images, cfg.downscale_px)
        job.photos = [f"data:{x.media_type};base64,{x.b64}" for x in photos]
        job.steps[-1] = {
            "label": "Photos",
            "detail": f"{len(photos)} of {len(p.photo_urls)} at {cfg.downscale_px}px"
                      + (f" · {'; '.join(notes)}" if notes else ""),
            "state": "done",
        }

        if photos:
            job.step("Damage analysis", "effort=max", "running")
            d = assess_damage(claude, p, photos)
            job.steps[-1] = {
                "label": "Damage analysis",
                "detail": f"{len(d.findings)} finding(s), "
                          f"{len(d.restoration_signs)} restoration sign(s)",
                "state": "done",
            }
            job.damage = d.model_dump(mode="json")
            (out / "damage.md").write_text(damage_md(p, d, photos, notes, cfg.model))
        else:
            job.step("Damage analysis", "skipped — no usable photos", "skipped")

        (out / "usage.md").write_text(usage_md(claude.usage))
        job.usage = {"calls": claude.usage.calls,
                     "input": claude.usage.input_tokens,
                     "output": claude.usage.output_tokens,
                     "cache_read": claude.usage.cache_read,
                     "usd": claude.usage.usd,
                     "per_call": claude.usage.per_call}
        # The JSON is the source of truth — markdown and PDF render from it,
        # so history survives a template change with no further API calls.
        store.save(out, {
            "vin": job.vin, "run_id": job.run_id,
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "vehicle": job.vehicle, "coverage": job.coverage, "model": cfg.model,
            "guarantee": job.guarantee, "damage": job.damage,
            "photos": job.photos, "usage": job.usage,
        })
        job.state = "done"
    except Exception as e:  # noqa: BLE001 — surface it in the UI, don't kill the server
        job.state = "error"
        job.error = f"{type(e).__name__}: {e}"
        traceback.print_exc()


def rich_vins(cfg: Settings, limit: int = 12) -> list[dict]:
    sql = """
      SELECT v.vin, v.year, v.make, v.model,
             (SELECT count(*) FROM carfax_reports f WHERE f.vin=v.vin) cfx,
             (SELECT count(*) FROM vehicle_attributes t WHERE t.vin=v.vin) attrs
        FROM vehicles v
       WHERE EXISTS (SELECT 1 FROM apiauctions_records a WHERE a.vin=v.vin)
       ORDER BY attrs DESC LIMIT %s"""
    with psycopg.connect(cfg.database_url) as conn:
        rows = conn.execute(sql, (limit,)).fetchall()
    return [
        {"vin": r[0], "name": f"{r[1] or ''} {r[2] or ''} {r[3] or ''}".strip(),
         "carfax": bool(r[4]), "attrs": r[5]}
        for r in rows
    ]


class Handler(BaseHTTPRequestHandler):
    cfg: Settings

    def log_message(self, *a):  # quiet — the page shows progress
        pass

    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code: int = 200) -> None:
        self._send(code, json.dumps(obj, default=str).encode(), "application/json")

    def do_GET(self) -> None:
        if self.path == "/" or self.path.startswith("/?"):
            self._send(200, (HERE / "static" / "index.html").read_bytes(),
                       "text/html; charset=utf-8")
        elif self.path == "/api/vins":
            try:
                self._json({"vins": rich_vins(self.cfg)})
            except psycopg.Error as e:
                self._json({"error": str(e)}, 500)
        elif self.path.startswith("/api/job/"):
            job = JOBS.get(self.path.rsplit("/", 1)[-1])
            self._json(asdict(job) if job else {"error": "unknown job"},
                       200 if job else 404)
        elif self.path == "/api/config":
            self._json({"model": self.cfg.model, "effort": self.cfg.effort,
                        "max_images": self.cfg.max_images,
                        "has_key": self.cfg.has_api_key()})
        elif self.path.startswith("/api/history"):
            # /api/history            every stored run
            # /api/history/<VIN>      one vehicle's runs
            tail = self.path[len("/api/history"):].strip("/")
            runs = store.history(self.cfg.out_dir, tail.upper() or None)
            self._json({"runs": [r.to_json() for r in runs]})
        elif self.path.startswith("/api/run/"):
            # /api/run/<VIN>/<run_id> — replay a stored assessment
            parts = self.path.split("/")
            if len(parts) != 5:
                self._json({"error": "bad path"}, 400)
                return
            d = store.find_run(self.cfg.out_dir, parts[3].upper(), parts[4])
            rec = store.load(d) if d else None
            self._json(rec or {"error": "no such run"}, 200 if rec else 404)
        elif self.path.startswith("/api/pdf/"):
            self._pdf(self.path.split("/"))
        else:
            self._json({"error": "not found"}, 404)

    def _pdf(self, parts: list[str]) -> None:
        """/api/pdf/<VIN>/<run_id> — render on demand, then cache the file."""
        if len(parts) != 5:
            self._json({"error": "bad path"}, 400)
            return
        vin, run_id = parts[3].upper(), parts[4]
        d = store.find_run(self.cfg.out_dir, vin, run_id)
        rec = store.load(d) if d else None
        if not rec:
            self._json({"error": "no such run"}, 404)
            return
        dest = d / "report.pdf"
        if not dest.exists():
            try:
                pdfgen.render(rec, dest, rec.get("photos") or [])
            except Exception as e:  # noqa: BLE001
                self._json({"error": f"PDF render failed: {e}"}, 500)
                return
        body = dest.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header("Content-Disposition",
                         f'attachment; filename="vin-lab_{vin}_{run_id}.pdf"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        if self.path != "/api/run":
            self._json({"error": "not found"}, 404)
            return
        n = int(self.headers.get("Content-Length", 0))
        vin = (json.loads(self.rfile.read(n) or b"{}").get("vin") or "").strip().upper()
        if len(vin) < 6:
            self._json({"error": "Enter a full VIN."}, 400)
            return
        if not self.cfg.has_api_key():
            self._json({"error": "ANTHROPIC_API_KEY is not set in .env"}, 400)
            return
        job = Job(id=uuid.uuid4().hex[:12], vin=vin)
        JOBS[job.id] = job
        threading.Thread(target=run_job, args=(job, self.cfg), daemon=True).start()
        self._json({"job": job.id})


def main() -> int:
    cfg = Settings.from_env()
    Handler.cfg = cfg
    if not cfg.has_api_key():
        print("\033[33mwarning:\033[0m ANTHROPIC_API_KEY is not set — "
              "the UI will load but runs will be refused.\n")
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"\033[1mvin-lab web\033[0m  →  http://localhost:{PORT}")
    print(f"\033[2mmodel {cfg.model} · effort {cfg.effort} · "
          f"{cfg.max_images} photos · Ctrl-C to stop\033[0m\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
