"""Settings of the VIN router, read from the environment (key NAMES are in deploy/CONFIG.md; values are the contract's proposals).

    BID_MAX_AGE_HOURS        6      N of docs/contracts/answer-contract.md section 8: a bid older than this is shown but never used
    BID_FINAL_MAX_AGE_DAYS   7      a final price (the lot closed at it) is used as the bid only this many days after the auction day; older is shown, not used
    FRESHNESS_FRESH_DAYS     2      answer-contract.md section 5: at most this many days between as_of and the data
    FRESHNESS_AGING_DAYS     7      up to this many days it is 'aging', beyond it 'stale'
    VIN_TRUST_ORDER          oracle which source order picks each field of a profile: 'oracle' (what the Oracle shows today, so the demo's numbers do
                                    not move; public.source_trust order 'oracle') or 'vin-central' (the order the stored vehicles row uses)
    VIN_DB_POOL_SIZE         4      read-only connections as role vin_models
    VIN_DB_POOL_WAIT_S       3      how long a request waits for a free connection before it is answered 503 busy
    VIN_PRICE_TIMEOUT_S      30     how long a VIN answer waits for the library's estimate before it is answered 503 busy
    VIN_PRICE_WORKERS        2      threads that run the library's estimate (the Oracle's own pool size)
    VIN_PRICE_MAX_PENDING    4      estimates allowed in the pool at once; past this a lookup is told the system is busy
    VIN_FACTS_TTL_S          300    how long the lot-import dates are kept before they are read again

A malformed value is an error that names the key (never the value is echoed beyond what the operator typed in the key itself).
"""
from __future__ import annotations

import os
import threading
from dataclasses import dataclass


class SettingsError(ValueError):
    """A key holds a value that cannot be used. The message names the key."""


def _num(env, key: str, default: float, *, lo: float | None = None, hi: float | None = None, integer: bool = False) -> float:
    raw = env.get(key)
    if raw is None or str(raw).strip() == "":
        return int(default) if integer else float(default)
    try:
        v = int(raw) if integer else float(raw)
    except ValueError:
        raise SettingsError(f"{key} must be a {'whole number' if integer else 'number'}") from None
    if v != v or (lo is not None and v < lo) or (hi is not None and v > hi):
        raise SettingsError(f"{key} is out of range")
    return v


@dataclass(frozen=True)
class Settings:
    bid_max_age_h: float = 6.0
    bid_final_max_age_days: int = 7
    fresh_days: int = 2
    aging_days: int = 7
    trust_order: str = "oracle"
    pool_size: int = 4
    pool_wait_s: float = 3.0
    price_timeout_s: float = 30.0
    price_workers: int = 2
    price_max_pending: int = 4
    facts_ttl_s: float = 300.0

    @classmethod
    def from_env(cls, env=None) -> "Settings":
        env = os.environ if env is None else env
        order = (env.get("VIN_TRUST_ORDER") or "oracle").strip().lower()
        if order not in ("oracle", "vin-central"):
            raise SettingsError("VIN_TRUST_ORDER must be oracle or vin-central")
        fresh = int(_num(env, "FRESHNESS_FRESH_DAYS", 2, lo=0, hi=365, integer=True))
        aging = int(_num(env, "FRESHNESS_AGING_DAYS", 7, lo=0, hi=3650, integer=True))
        if aging < fresh:
            raise SettingsError("FRESHNESS_AGING_DAYS must not be smaller than FRESHNESS_FRESH_DAYS")
        return cls(
            bid_max_age_h=float(_num(env, "BID_MAX_AGE_HOURS", 6, lo=0.01, hi=24 * 30)),
            bid_final_max_age_days=int(_num(env, "BID_FINAL_MAX_AGE_DAYS", 7, lo=0, hi=3650, integer=True)),
            fresh_days=fresh, aging_days=aging, trust_order=order,
            pool_size=int(_num(env, "VIN_DB_POOL_SIZE", 4, lo=1, hi=32, integer=True)),
            pool_wait_s=float(_num(env, "VIN_DB_POOL_WAIT_S", 3, lo=0.1, hi=60)),
            price_timeout_s=float(_num(env, "VIN_PRICE_TIMEOUT_S", 30, lo=1, hi=600)),
            price_workers=int(_num(env, "VIN_PRICE_WORKERS", 2, lo=1, hi=16, integer=True)),
            price_max_pending=int(_num(env, "VIN_PRICE_MAX_PENDING", 4, lo=1, hi=64, integer=True)),
            facts_ttl_s=float(_num(env, "VIN_FACTS_TTL_S", 300, lo=0, hi=86400)),
        )


_LOCK = threading.Lock()
_CURRENT: Settings | None = None


def get() -> Settings:
    """The process-wide settings, read once (a malformed key raises SettingsError the first time they are needed)."""
    global _CURRENT
    if _CURRENT is None:
        with _LOCK:
            if _CURRENT is None:
                _CURRENT = Settings.from_env()
    return _CURRENT


def set_for_tests(s: Settings | None) -> None:
    global _CURRENT
    _CURRENT = s
