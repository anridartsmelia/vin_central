"""The tailer: `progress.jsonl` of the library's long runs -> models.run and models.run_event, until those jobs write events themselves.

    python -m platform_models.worker.tailer [--once] [--file REL]...        (VIN_PLATFORM_ROLE=tailer, DATABASE_URL_BATCH; nice 10, cores 0-7)

The library's training and backtest runs (`demandlab.progress.Run`) append one JSON line per event to `<data root>/checkpoints/progress.jsonl`:
    {"t": "...", "run": "<kind>-<epoch>-<pid>", "kind": "...", "ev": "run_start" | "fit" | "approach_done" | "run_done", ...}
Nothing but the old monitor page reads that file. This process folds it into the database: one models.run row per library run id (kind 'progress.<kind>', label = the run
id) and one models.run_event row per line (event = `ev`, data = the rest of the line, src = the file, src_offset = the byte offset of the line).

Idempotent: the unique index (run_id, src, src_offset) makes a re-read of a line a no-op, so a restart resumes at the last stored offset (the line is read again and
ignored) and never duplicates; a file that became SMALLER than the stored offset (rotated: progress.prev.jsonl) is read from its start. Only complete lines (ending in a
newline) are taken: the writer flushes per line, a torn last line waits for the next poll. A line that is not JSON is skipped and counted.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import signal
import sys
import threading
import time
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

from . import common, jobs
from .common import ConfigError, jlog

DEFAULT_FILE = "checkpoints/progress.jsonl"
POLL_S = 2.0
BATCH = 500


def _parse_t(s) -> dt.datetime | None:
    try:
        d = dt.datetime.fromisoformat(str(s))
        return d if d.tzinfo else d.replace(tzinfo=dt.timezone.utc)
    except (TypeError, ValueError):
        return None


class Tailer:
    def __init__(self, root: Path, rels: list[str], conn_factory, *, poll_s: float = POLL_S):
        self.root, self.rels, self.conn_factory, self.poll_s = root, rels, conn_factory, poll_s
        self.stop = threading.Event()
        self.runs: dict[tuple[str, str], int] = {}       # (src, library run id) -> models.run.id
        self.stats = {"events": 0, "skipped": 0, "runs": 0, "polls": 0}

    # ------------------------------------------------------------------------------------------------ one file
    def _start_offset(self, conn, src: str, size: int) -> int:
        r = conn.execute("SELECT max(src_offset) AS m FROM models.run_event WHERE src = %s", (src,)).fetchone()
        off = int(r["m"]) if r and r["m"] is not None else 0
        return 0 if size < off else off

    def _run_id(self, conn, src: str, rec: dict) -> int:
        lib = str(rec.get("run") or "unknown")
        k = (src, lib)
        if k in self.runs:
            return self.runs[k]
        kind = f"progress.{rec.get('kind') or 'run'}"[:80]
        r = conn.execute("SELECT id FROM models.run WHERE kind = %s AND label = %s ORDER BY id LIMIT 1", (kind, lib)).fetchone()
        if r is None:
            started = _parse_t(rec.get("t")) or dt.datetime.now(dt.timezone.utc)
            params = {k2: v for k2, v in rec.items() if k2 not in ("t", "run", "kind", "ev")} if rec.get("ev") == "run_start" else {}
            r = conn.execute("INSERT INTO models.run (kind, label, status, params, host, started_at) VALUES (%s, %s, 'running', %s, %s, %s) RETURNING id",
                             (kind, lib, Jsonb(params), common.host_name(), started)).fetchone()
            self.stats["runs"] += 1
        self.runs[k] = int(r["id"])
        return self.runs[k]

    def _level(self, rec: dict) -> str:
        if rec.get("status") == "failed" or rec.get("error") or rec.get("ev") == "run_failed":
            return "warn"
        return "info"

    def ingest(self, conn, rel: str) -> int:
        """Read what is new in one file; returns the number of events stored."""
        path = self.root / rel
        try:
            size = path.stat().st_size
        except OSError:
            return 0
        src = rel
        off = self._start_offset(conn, src, size)
        stored = 0
        with path.open("rb") as fh:
            fh.seek(off)
            pos = off
            batch: list[tuple[int, dict, int]] = []
            while True:
                raw = fh.readline()
                if not raw or not raw.endswith(b"\n"):
                    break                                   # EOF or a torn last line: wait for the writer
                try:
                    rec = json.loads(raw)
                    if not isinstance(rec, dict) or "ev" not in rec:
                        raise ValueError
                except ValueError:
                    self.stats["skipped"] += 1
                    pos += len(raw)
                    continue
                batch.append((pos, rec, len(raw)))
                pos += len(raw)
                if len(batch) >= BATCH:
                    stored += self._store(conn, src, batch)
                    batch = []
            if batch:
                stored += self._store(conn, src, batch)
        return stored

    def _store(self, conn, src: str, batch: list[tuple[int, dict, int]]) -> int:
        n = 0
        with conn.transaction():
            for off, rec, _ln in batch:
                rid = self._run_id(conn, src, rec)
                at = _parse_t(rec.get("t")) or dt.datetime.now(dt.timezone.utc)
                data = {k: v for k, v in rec.items() if k not in ("t", "run", "kind", "ev")}
                cur = conn.execute("INSERT INTO models.run_event (run_id, at, level, event, data, src, src_offset) VALUES (%s, %s, %s, %s, %s, %s, %s) "
                                   "ON CONFLICT (run_id, src, src_offset) WHERE src IS NOT NULL DO NOTHING",
                                   (rid, at, self._level(rec), str(rec.get("ev"))[:200], Jsonb(data) if data else None, src, off))
                n += cur.rowcount
                if rec.get("ev") == "run_done":
                    conn.execute("UPDATE models.run SET status = 'succeeded', finished_at = %s, summary = %s WHERE id = %s AND status = 'running'", (at, Jsonb(data), rid))
        self.stats["events"] += n
        return n

    # ------------------------------------------------------------------------------------------------ loop
    def run(self, once: bool = False) -> int:
        conn = None
        beat = 0.0
        while not self.stop.is_set():
            try:
                if conn is None or conn.closed:
                    conn = self.conn_factory()
                self.stats["polls"] += 1
                total = sum(self.ingest(conn, rel) for rel in self.rels)
                if total:
                    jlog("tailed", events=total, stats=self.stats)
                if once:
                    return 0
                if time.monotonic() - beat > 30:
                    beat = time.monotonic()
                    jobs.worker_beat(conn, worker=os.environ.get("WORKER_NAME") or "tailer-1", role="tailer", queues=[], capabilities=[], info={"stats": self.stats, "files": self.rels},
                                     pid=os.getpid(), host=common.host_name(), version=None)
            except (psycopg.OperationalError, psycopg.InterfaceError) as e:
                jlog("database_unavailable", "warning", error=type(e).__name__)
                conn = None
                self.stop.wait(5.0)
                continue
            self.stop.wait(self.poll_s)
        return 0


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    once = "--once" in argv
    env_files = [x.strip() for x in (os.environ.get("TAILER_FILES") or "").split(",") if x.strip()]
    rels = [argv[i + 1] for i, a in enumerate(argv) if a == "--file" and i + 1 < len(argv)] or env_files or [DEFAULT_FILE]
    try:
        common.check_environment("tailer")
    except ConfigError as e:
        raise common.fail_config(str(e)) from None
    common.prepare_environment("tailer", os.environ)
    resources = common.apply_resources("tailer")
    from platform_models import startup_assert
    startup_assert.enforce()
    try:
        root = common.data_root()
    except ConfigError as e:
        raise common.fail_config(str(e)) from None
    for rel in rels:
        if os.path.isabs(rel) or ".." in Path(rel).parts:
            raise common.fail_config("--file must be a relative path inside the data root")
    t = Tailer(root, rels, lambda: common.connect("tailer", application_name="platform-tailer"))
    signal.signal(signal.SIGTERM, lambda *_: t.stop.set())
    signal.signal(signal.SIGINT, lambda *_: t.stop.set())
    jlog("tailer_starting", root=str(root), files=rels, once=once, resources=resources, pid=os.getpid())
    return t.run(once=once)


if __name__ == "__main__":
    sys.exit(main())
