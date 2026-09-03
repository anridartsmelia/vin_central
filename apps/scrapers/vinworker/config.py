"""Environment-driven settings, loaded once and passed around explicitly.

Everything comes from the process env, with `.env` (next to the scraper
scripts) loaded first — same behavior the flat worker.py always had.
"""
from __future__ import annotations

import os
import socket
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv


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


@dataclass(frozen=True)
class Settings:
    backend_url: str
    worker_token: str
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

    @classmethod
    def from_env(cls) -> "Settings":
        home = _find_home()
        # Real environment variables always win; a mounted file is the fallback.
        cls.env_file_used = load_env_file(home)
        return cls(
            backend_url=os.getenv("BACKEND_URL", "http://localhost:3001").rstrip("/"),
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
        )

    def for_worker(self, index: int) -> "Settings":
        """Per-process copy with a distinct worker id (host, host-2, host-3…)."""
        if index <= 1 and self.workers == 1:
            return self
        return Settings(**{**self.__dict__, "worker_id": f"{self.worker_id}-{index}"})
