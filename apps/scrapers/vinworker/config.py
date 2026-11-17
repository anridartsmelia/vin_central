"""Environment-driven settings, loaded once and passed around explicitly.

Everything comes from the process env, with `.env` (next to the scraper
scripts) loaded first — same behavior the flat worker.py always had.
"""
from __future__ import annotations

import os
import socket
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv

from .capabilities import derive as derive_capabilities


def _find_home() -> Path:
    """Directory that holds the standalone scraper scripts + data/.

    Priority: $SCRAPERS_HOME, then the package's parent (repo / Docker /app
    layout, where scraper.py sits next to the vinworker/ package), then cwd.
    """
    env = os.getenv("SCRAPERS_HOME")
    if env:
        return Path(env).resolve()
    pkg_parent = Path(__file__).resolve().parent.parent
    if (pkg_parent / "scraper.py").exists():
        return pkg_parent
    return Path.cwd()


def env_file_candidates(home: Path) -> list:
    """Places a mounted .env might live, most specific first.

    Secret managers mount files wherever their tooling defaults to, so relying
    on a single hard-coded path turns a mount-path mismatch into a bare
    "WORKER_TOKEN is not set". Set $ENV_FILE to skip the search entirely.
    """
    explicit = os.getenv("ENV_FILE")
    if explicit:
        return [Path(explicit)]
    return [
        home / ".env",
        Path.cwd() / ".env",
        Path("/app/.env"),
        Path("/etc/vinworker/.env"),
        Path("/etc/secrets/.env"),
        Path("/vault/secrets/.env"),
        Path("/secrets/.env"),
    ]


def load_env_file(home: Path) -> "Path | None":
    """Load the first .env found. Returns the path used, or None."""
    seen = set()
    for path in env_file_candidates(home):
        if path in seen:
            continue
        seen.add(path)
        if path.is_file():
            load_dotenv(path)  # does not override real env vars
            return path
    return None


class ConfigError(ValueError):
    """The environment asks for something the worker must not do; it refuses to start."""


# Ports of the frozen live demo (tools/stage/ports.env LIVE_PORTS). A dry-run worker never talks to them: it
# claims real queue rows and completes them without scraping, which is only acceptable on a stage backend.
_LIVE_PORTS = frozenset({3001, 5190, 5173, 5180, 8099, 8110, 8600, 5432})
_LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})


def check_dry_run_target(backend_url: str) -> None:
    """Refuse a dry run against anything but a loopback backend that is not a live port."""
    parsed = urlparse(backend_url)
    host = (parsed.hostname or "").lower()
    if host not in _LOOPBACK:
        raise ConfigError(f"DRY_RUN refuses BACKEND_URL {backend_url!r}: a dry run may only talk to a loopback stage backend")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    if port in _LIVE_PORTS:
        raise ConfigError(f"DRY_RUN refuses port {port}: it is a live demo port (a dry run would complete real jobs without scraping)")


def _flag(name: str, default: str = "false") -> bool:
    return os.getenv(name, default).strip().lower() in ("1", "true", "yes", "on")


def _num(name: str, default: float, low: float, high: float) -> float:
    raw = os.getenv(name, "").strip()
    try:
        value = float(raw) if raw else float(default)
    except ValueError:
        raise ConfigError(f"{name}={raw!r} is not a number") from None
    return min(max(value, low), high)


@dataclass(frozen=True)
class Settings:
    backend_url: str
    worker_token: str   # LEGACY shared token (X-Worker-Token); used only when service_token is empty
    worker_id: str
    poll_seconds: int
    workers: int
    headless: bool
    home: str          # dir with scraper.py / iaai_scraper.py / …
    data_dir: str      # scrape output dir (CSVs, JSON, screenshots)
    profiles_dir: str  # Playwright persistent profiles (login sessions)
    heartbeat: str     # file touched each poll, for container liveness probes
    schedules: str = ""  # local scheduler spec, e.g. "myauto=60,copart=1440"
    extra: dict = field(default_factory=dict)
    # ---- scoped service token, capabilities, leases, dry run ------------------------------------------
    service_token: str = ""       # X-Service-Token, class worker-scrape, scope worker:claim (preferred)
    capabilities: tuple = ()      # what this worker advertises on every claim (see capabilities.py)
    queue: str = "scrape"
    lease_seconds: int = 900      # asked for on claim and on every heartbeat (plan: lease 15 min)
    heartbeat_seconds: float = 60.0  # lease heartbeat while a job runs (plan: 60 s)
    dry_run: bool = False         # claim and complete jobs without scraping anything (stage: no credentials)
    dry_run_seconds: float = 0.0  # how long the dry-run handler "works" (to exercise heartbeats and leases)

    @property
    def auth_scheme(self) -> str:
        """'service' (X-Service-Token), 'legacy' (X-Worker-Token) or 'none'."""
        return "service" if self.service_token else ("legacy" if self.worker_token else "none")

    @classmethod
    def from_env(cls) -> "Settings":
        home = _find_home()
        # Real environment variables always win; a mounted file is the fallback.
        cls.env_file_used = load_env_file(home)
        backend_url = os.getenv("BACKEND_URL", "http://localhost:3001").rstrip("/")
        lease = int(_num("LEASE_SECONDS", 900, 60, 86400))
        # A heartbeat must land several times inside one lease, or a single lost request costs the job.
        beat = _num("HEARTBEAT_SECONDS", 60, 1.0, max(1.0, lease / 3.0))
        dry_run = _flag("DRY_RUN")
        if dry_run:
            check_dry_run_target(backend_url)
        return cls(
            backend_url=backend_url,
            worker_token=os.getenv("WORKER_TOKEN", ""),
            worker_id=os.getenv("WORKER_ID", socket.gethostname()),
            poll_seconds=max(1, int(os.getenv("POLL_SECONDS", "10"))),
            workers=max(1, int(os.getenv("WORKERS", "1"))),
            headless=os.getenv("HEADLESS", "true").strip().lower() == "true",
            home=str(home),
            data_dir=os.getenv("DATA_DIR", str(home / "data")),
            profiles_dir=os.getenv("PROFILES_DIR", str(home)),
            heartbeat=os.getenv("HEARTBEAT_FILE", "/tmp/vinworker-heartbeat"),
            schedules=os.getenv("SCHEDULES", "").strip(),
            service_token=os.getenv("SERVICE_TOKEN", "").strip(),
            capabilities=derive_capabilities(
                sources=os.getenv("SOURCES"),
                office_vpn=_flag("OFFICE_VPN"),
                explicit=os.getenv("CAPABILITIES"),
            ),
            queue=os.getenv("QUEUE", "scrape").strip() or "scrape",
            lease_seconds=lease,
            heartbeat_seconds=beat,
            dry_run=dry_run,
            dry_run_seconds=_num("DRY_RUN_SECONDS", 0, 0, 3600),
        )

    def for_worker(self, index: int) -> "Settings":
        """Per-process copy with a distinct worker id (host, host-2, host-3…)."""
        if index <= 1 and self.workers == 1:
            return self
        return Settings(**{**self.__dict__, "worker_id": f"{self.worker_id}-{index}"})
