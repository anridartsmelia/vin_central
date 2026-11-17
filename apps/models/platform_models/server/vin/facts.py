"""`meta`: which snapshot an answer comes from and which day its data runs to (docs/contracts/answer-contract.md sections 2 and 5, schemas/meta.schema.json).

  snapshot_set_id, snapshot   the serving set the process holds (hotswap.HOLDER.target): what the registry's pointer names, the numbers the answer was computed on
  data_as_of                  the last day of sales data behind the numbers (the store's own manifest `asof`; the old Oracle field `asof`)
  data_dates                  per source: sales_through, central_as_of (the vin-central snapshot the library priced on), copart_import, iaai_import (the newest lot import
                              in public.v_lots, kept for VIN_FACTS_TTL_S), myauto_import (null: the role this process reads as has no view on that source yet)
  freshness                   fresh / aging / stale by the days between as_of and data_as_of (FRESHNESS_FRESH_DAYS 2, FRESHNESS_AGING_DAYS 7), `unknown` without a date

Every number says where it comes from; an old date is shown, never hidden. On the stage copy the lot imports are weeks old and so every answer says `stale`: that is the
intended honest state (answer-contract.md section 5), not a defect.
"""
from __future__ import annotations

import datetime as dt
import re
import threading
import time

from .. import hotswap
from . import config, db
from .resolver import iso_z, parse_ts

_LOCK = threading.Lock()
_IMPORTS: tuple[float, dict[str, str | None]] | None = None


def lot_import_dates(ttl_s: float | None = None) -> dict[str, str | None]:
    """{'copart': 'YYYY-MM-DD', 'iaai': ...}: the newest `imported_at` per source (the day the row was FIRST created), cached for a while."""
    global _IMPORTS
    ttl = config.get().facts_ttl_s if ttl_s is None else ttl_s
    now = time.monotonic()
    with _LOCK:
        if _IMPORTS is not None and now - _IMPORTS[0] < ttl:
            return _IMPORTS[1]

    def run(conn):
        with conn.cursor() as cur:
            cur.execute("SELECT source, max(imported_at) FROM public.v_lots GROUP BY source")
            return {r[0]: (parse_ts(r[1]).date().isoformat() if parse_ts(r[1]) else None) for r in cur.fetchall()}
    got = db.pool().call(run)
    with _LOCK:
        _IMPORTS = (now, got)
    return got


def reset_cache() -> None:
    global _IMPORTS
    with _LOCK:
        _IMPORTS = None


def data_as_of() -> str | None:
    """The last day of sales data of the serving store, or None while no store is held."""
    s = hotswap.HOLDER.store
    raw = str(((s or {}).get("manifest") or {}).get("asof") or "")[:10]
    return raw if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw) else None


def freshness(as_of: str, data_as_of_: str | None, settings: config.Settings | None = None) -> dict:
    s = settings or config.get()
    if not data_as_of_:
        return {"status": "unknown", "age_days": None}
    age = (dt.date.fromisoformat(as_of) - dt.date.fromisoformat(data_as_of_)).days
    age = max(0, age)
    status = "fresh" if age <= s.fresh_days else "aging" if age <= s.aging_days else "stale"
    return {"status": status, "age_days": age}


def central_as_of(est: dict | None) -> str | None:
    """The day of the vin-central snapshot the library priced on ('2026-10-19T00-56Z' -> '2026-10-19')."""
    label = ((est or {}).get("inputs") or {}).get("central") or ""
    m = re.match(r"(\d{4}-\d{2}-\d{2})", str(label))
    return m.group(1) if m else None


def meta(*, as_of: str, rid: str | None, est: dict | None = None, now: dt.datetime | None = None, served_from: str = "computed") -> dict:
    """The `meta` block (meta.schema.json). Needs a serving set: raises StoreNotReady when the process holds none."""
    t = hotswap.HOLDER.target
    if t is None:
        raise hotswap.StoreNotReady("no serving set is loaded")
    sales = data_as_of()
    try:
        imports = lot_import_dates()
    except Exception:  # noqa: BLE001 - dates are context; a database failure here must not turn a priced answer into an error
        imports = {}
    out = {
        "contract": "answer/v1", "currency": "USD",
        "snapshot_set_id": int(t.set_id), "snapshot": t.derived_label,
        "as_of": as_of, "data_as_of": sales,
        "data_dates": {"sales_through": sales, "central_as_of": central_as_of(est),
                       "copart_import": imports.get("copart"), "iaai_import": imports.get("iaai"), "myauto_import": None},
        "freshness": freshness(as_of, sales),
        "computed_at": iso_z(now or dt.datetime.now(dt.timezone.utc)),
        "served_from": served_from,
    }
    if rid:
        out["rid"] = rid
    return out
