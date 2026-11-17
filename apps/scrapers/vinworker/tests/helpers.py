"""Shared test helpers: build Settings without the environment, a temp heartbeat file, a quiet logger."""
from __future__ import annotations

import logging
import os
import tempfile

from ..capabilities import derive
from ..config import Settings

NO_VPN = derive(office_vpn=False)
WITH_VPN = derive(office_vpn=True)


def make_settings(url: str, **over) -> Settings:
    base = dict(
        backend_url=url,
        worker_token="",
        worker_id="test-worker",
        poll_seconds=1,
        workers=1,
        headless=True,
        home="/nonexistent-scrapers-home",
        data_dir=os.path.join(tempfile.gettempdir(), "vinworker-test-data"),
        profiles_dir=os.path.join(tempfile.gettempdir(), "vinworker-test-profiles"),
        heartbeat=os.path.join(tempfile.gettempdir(), "vinworker-test-heartbeat"),
        service_token="service-token",
        capabilities=NO_VPN,
        lease_seconds=60,
        heartbeat_seconds=0.1,
        dry_run=True,
        dry_run_seconds=0.0,
    )
    base.update(over)
    return Settings(**base)


def quiet() -> None:
    logging.getLogger("vinworker").setLevel(logging.CRITICAL)
