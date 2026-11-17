"""vinworker CLI.

    vinworker start [--workers N] [--once] [--schedule "src=min,…"] [--dry-run]
    vinworker trigger SOURCE [--vin …] [--max-pages …] [--arg k=v] [--wait]
    vinworker run SOURCE [--vin …] [--max-pages …] [--headful]   (local, no queue)
    vinworker jobs [--limit N]
    vinworker sources
    vinworker health
    vinworker capabilities
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import List, Optional

from . import __version__
from .backend import BackendClient, BackendError
from .config import Settings, check_dry_run_target
from .log import setup as setup_logging

TERMINAL_STATUSES = {"success", "error", "cancelled"}


# ---------------------------------------------------------------- helpers

def _job_args(opts: argparse.Namespace) -> dict:
    args: dict = {}
    if getattr(opts, "vin", None):
        args["vin"] = opts.vin.strip().upper()
    if getattr(opts, "max_pages", None):
        args["maxPages"] = opts.max_pages
    for pair in getattr(opts, "arg", None) or []:
        key, sep, value = pair.partition("=")
        if not sep:
            raise SystemExit(f"--arg expects key=value, got '{pair}'")
        try:
            args[key] = json.loads(value)  # numbers/bools/lists pass through typed
        except ValueError:
            args[key] = value
    return args


def _explain_missing_token(cfg: Settings) -> None:
    """Say exactly what was checked — "WORKER_TOKEN is not set" alone gives an
    operator nothing to act on when a secret failed to mount."""
    from .config import env_file_candidates

    used = getattr(Settings, "env_file_used", None)
    print("ERROR: neither SERVICE_TOKEN nor WORKER_TOKEN is set — the worker cannot authenticate.\n", file=sys.stderr)
    if used:
        print(f"  Loaded an env file from: {used}", file=sys.stderr)
        print("  ...but it did not define SERVICE_TOKEN (or the legacy WORKER_TOKEN).\n", file=sys.stderr)
    else:
        print("  No .env file was found. Looked in:", file=sys.stderr)
        for p in env_file_candidates(Path(cfg.home)):
            print(f"    - {p}", file=sys.stderr)
        print(file=sys.stderr)
    print("  Fix by either:", file=sys.stderr)
    print("    * setting SERVICE_TOKEN as an environment variable (preferred in", file=sys.stderr)
    print("      Kubernetes: envFrom a Secret), or", file=sys.stderr)
    print("    * mounting the .env at one of the paths above, or", file=sys.stderr)
    print("    * pointing ENV_FILE at wherever it is mounted.\n", file=sys.stderr)
    print("  SERVICE_TOKEN is the token of the backend's worker-scrape client (scope worker:claim).", file=sys.stderr)
    print("  WORKER_TOKEN is the old shared token; the backend accepts it only while WORKER_TOKEN_LEGACY=true.",
          file=sys.stderr)


def _print_job(job: dict) -> None:
    finished = job.get("finishedAt") or ""
    result = job.get("result") or {}
    line = (f"#{job['id']:<5} {job['source']:<14} {job['status']:<9} "
            f"{job.get('triggerType', ''):<8} {job.get('requestedBy') or '':<24}")
    extra = job.get("message") if job["status"] == "error" else json.dumps(result)[:80]
    print(f"{line} {finished[:19]:<19} {extra or ''}")


# ---------------------------------------------------------------- commands

def cmd_start(cfg: Settings, opts: argparse.Namespace) -> int:
    if cfg.auth_scheme == "none":
        _explain_missing_token(cfg)
        return 1

    from .worker import Worker, install_signal_handlers

    if opts.once:
        setup_logging(cfg.worker_id)
        return Worker(cfg).run_once()

    if cfg.workers == 1:
        setup_logging(cfg.worker_id)
        stop = threading.Event()
        install_signal_handlers(stop)
        scheduler = None
        if cfg.schedules:
            from .scheduler import LocalScheduler
            scheduler = LocalScheduler(cfg)
            scheduler.start()
        code = Worker(cfg, stop).run_forever()
        if scheduler:
            scheduler.stop()
        return code

    from .supervisor import Supervisor
    setup_logging(f"{cfg.worker_id}/sup")
    return Supervisor(cfg).run()


def cmd_trigger(cfg: Settings, opts: argparse.Namespace) -> int:
    backend = BackendClient(cfg)
    res = backend.enqueue(opts.source, _job_args(opts), requested_by=f"cli:{cfg.worker_id}")
    job = res["job"]
    if not res.get("enqueued"):
        print(f"not enqueued: {res.get('message')} (job #{job['id']} is {job['status']})")
        return 0 if opts.wait else 2

    print(f"enqueued {opts.source} job #{job['id']}")
    if not opts.wait:
        return 0

    print("waiting for a worker to pick it up (Ctrl-C detaches, the job keeps running)…")
    while True:
        time.sleep(3)
        current = next((j for j in backend.jobs(limit=50) if j["id"] == job["id"]), None)
        if current and current["status"] in TERMINAL_STATUSES:
            _print_job(current)
            return 0 if current["status"] == "success" else 1


def cmd_run(cfg: Settings, opts: argparse.Namespace) -> int:
    """Run a scraper locally, right now — no queue, no backend ingest."""
    from .handlers import registry

    if cfg.dry_run:
        from .dryrun import registry as dry_registry
        sources = dry_registry()
    else:
        sources = registry()
    if opts.source not in sources:
        print(f"unknown source '{opts.source}' — try: {', '.join(sources)}", file=sys.stderr)
        return 2
    if opts.headful:
        cfg = Settings(**{**cfg.__dict__, "headless": False})

    log = setup_logging(cfg.worker_id)
    log.info("local run: %s args=%s (nothing will be ingested)", opts.source, _job_args(opts))
    out = sources[opts.source].run(_job_args(opts), cfg)
    log.info("done: %s", out.result)

    if out.payload is not None and not opts.no_save:
        Path(cfg.data_dir).mkdir(parents=True, exist_ok=True)
        dest = Path(cfg.data_dir) / f"manual_{opts.source}_{datetime.now():%Y%m%d_%H%M%S}.json"
        dest.write_text(json.dumps(out.payload, ensure_ascii=False, indent=1))
        log.info("payload saved to %s (use 'vinworker trigger %s' to scrape+ingest via the queue)",
                 dest, opts.source)
    return 0


def cmd_jobs(cfg: Settings, opts: argparse.Namespace) -> int:
    for job in BackendClient(cfg).jobs(limit=opts.limit):
        _print_job(job)
    return 0


def cmd_sources(cfg: Settings, _opts: argparse.Namespace) -> int:
    from .handlers import registry
    for s in registry().values():
        print(f"{s.name:<15} {s.description}")
    return 0


def cmd_healthcheck(cfg: Settings, opts: argparse.Namespace) -> int:
    """Container liveness probe: is the heartbeat file recent enough?"""
    path = Path(cfg.heartbeat)
    if not path.exists():
        print(f"no heartbeat at {path}")
        return 1
    age = time.time() - path.stat().st_mtime
    if age > opts.max_age:
        print(f"heartbeat is {int(age)}s old (limit {opts.max_age}s)")
        return 1
    print(f"ok ({int(age)}s old)")
    return 0


def cmd_health(cfg: Settings, _opts: argparse.Namespace) -> int:
    backend = BackendClient(cfg)
    ready = backend.healthy()
    print(f"backend  {cfg.backend_url}  ->  {'ready' if ready else 'UNREACHABLE'}")
    if not ready:
        return 1
    try:
        backend.jobs(limit=1)
        print(f"credential accepted ({cfg.auth_scheme}: "
              f"{'X-Service-Token' if cfg.auth_scheme == 'service' else 'legacy X-Worker-Token'})")
        return 0
    except BackendError as e:
        print(f"credential REJECTED ({e})")
        return 1


def cmd_capabilities(cfg: Settings, _opts: argparse.Namespace) -> int:
    """What this worker would advertise on a claim. Offline: nothing is sent."""
    print(f"worker id     {cfg.worker_id}")
    print(f"queue         {cfg.queue}")
    print(f"capabilities  {','.join(cfg.capabilities)}")
    print(f"lease         {cfg.lease_seconds}s, heartbeat every {cfg.heartbeat_seconds:g}s")
    print(f"credential    {cfg.auth_scheme}")
    print(f"dry run       {'yes (nothing is scraped)' if cfg.dry_run else 'no'}")
    return 0


# ------------------------------------------------------------------ parser

def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="vinworker",
                                 description="VIN Central scraper worker application")
    ap.add_argument("--version", action="version", version=f"vinworker {__version__}")
    sub = ap.add_subparsers(dest="command", required=True)

    p = sub.add_parser("start", help="start the worker pool (long-running)")
    p.add_argument("--workers", type=int, help="parallel worker processes (default $WORKERS or 1)")
    p.add_argument("--once", action="store_true", help="process at most one job, then exit (CronJob mode)")
    p.add_argument("--schedule", help='local interval scheduler, e.g. "myauto=60,copart=1440"')
    p.add_argument("--dry-run", action="store_true",
                   help="claim and complete jobs without scraping (stage; loopback backend only; same as DRY_RUN=true)")
    p.set_defaults(fn=cmd_start)

    for name, fn, help_ in (("trigger", cmd_trigger, "enqueue a job on the backend queue"),
                            ("run", cmd_run, "run a scraper locally, bypassing the queue")):
        p = sub.add_parser(name, help=help_)
        p.add_argument("source", help="myauto | copart | iaai | autohelperbot")
        p.add_argument("--vin", help="VIN (autohelperbot)")
        p.add_argument("--max-pages", type=int, help="page cap (myauto)")
        p.add_argument("--arg", action="append", metavar="KEY=VALUE",
                       help="extra job arg, repeatable (value parsed as JSON when possible)")
        if name == "trigger":
            p.add_argument("--wait", action="store_true", help="block until the job finishes")
        else:
            p.add_argument("--headful", action="store_true", help="show the browser window")
            p.add_argument("--no-save", action="store_true", help="don't write the payload JSON to data/")
            p.add_argument("--dry-run", action="store_true", help="use the dry-run handler (nothing is scraped)")
        p.set_defaults(fn=fn)

    p = sub.add_parser("jobs", help="list recent jobs")
    p.add_argument("--limit", type=int, default=20)
    p.set_defaults(fn=cmd_jobs)

    sub.add_parser("sources", help="list available scrape sources").set_defaults(fn=cmd_sources)
    sub.add_parser("health", help="check backend reachability + token").set_defaults(fn=cmd_health)
    sub.add_parser("capabilities", help="print what this worker would advertise on a claim (offline)"
                   ).set_defaults(fn=cmd_capabilities)

    p = sub.add_parser("healthcheck", help="liveness probe: heartbeat file freshness")
    p.add_argument("--max-age", type=int, default=300, help="seconds before stale (default 300)")
    p.set_defaults(fn=cmd_healthcheck)
    return ap


def main(argv: Optional[List[str]] = None) -> int:
    opts = build_parser().parse_args(argv)
    try:
        cfg = Settings.from_env()
        # CLI flags override env.
        overrides = {}
        if getattr(opts, "workers", None):
            overrides["workers"] = max(1, opts.workers)
        if getattr(opts, "schedule", None):
            overrides["schedules"] = opts.schedule
        if getattr(opts, "dry_run", False):
            check_dry_run_target(cfg.backend_url)
            overrides["dry_run"] = True
        if overrides:
            cfg = Settings(**{**cfg.__dict__, **overrides})
    except ValueError as e:  # ConfigError, CapabilityError: the environment asks for something that is refused
        print(f"ERROR: {e}", file=sys.stderr)
        return 2

    try:
        return opts.fn(cfg, opts)
    except BackendError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
