"""One VIN, one profile, and an honest account of where each field came from (ported from vinoracle/resolve.py).

Five sources describe the same car and they do not always agree. NHTSA decodes the VIN itself, so it is authoritative about what the factory built. Copart and
IAAI hold the physical lot, so they are authoritative about its odometer and its damage. apiauctions aggregates. AutoHelperBot is a scrape of a scrape. Rather
than letting the last writer win, every field keeps all its claimants: one is chosen by a per-field trust order and the rest are kept beside it, so a
disagreement about model year (which moves the price by roughly 6.5% a year) is shown, not averaged away.

What changed against the Oracle:

  * One query on the contract view `public.v_vehicle_profile_v1` with `WHERE vin = $1` (primary key of vehicles, the vin index of vehicle_attributes), through
    a pooled read-only connection as role vin_models. The Oracle read two base tables by comparing the upper-cased VIN column with the upper-cased parameter, which
    cannot use the primary key, over an unpooled connection as a powerful role. The view needs no privilege on a base table.
  * The view hands over EVERY claim of every field with its source, rank and `observed_at`. The profile re-picks the value by the trust order of
    `public.source_trust` (order 'oracle' by default, so the demo's numbers do not move; VIN_TRUST_ORDER=vin-central takes the view's own pick, the order
    that wrote the stored vehicles row). The order is read from the view `public.v_source_trust_v1`, the one place trust is written down.
  * Each claim also carries `observed_at` (answer-contract.md section 8 needs it to age a bid).
  * Whether a car is a passenger car is the library's CAR_MAKES (normalize.is_car), not a blacklist of its own.

One known difference: a VIN that has attributes but no `vehicles` row (one such VIN on the stage copy, 1HGCM82633A004352, eight NHTSA rows) is "found" by the
Oracle and "not found" here, because the view is one row per vehicle. docs/data-quality-report.md section 1 lists it; the foreign keys resolve it.
"""
from __future__ import annotations

import datetime as dt
import re
import threading
import time
from dataclasses import dataclass, field as dc_field
from typing import Any, Iterable

from . import config, db, normalize

#: The six `vehicles` columns that are themselves a claim ("vin-central"): the summary row is what the rest of vin-central reads, recorded as its own source
#: rather than merged silently, so a summary that drifted from its own attribute rows shows up as a dispute instead of quietly winning.
ROW_CLAIMS = (("year", "year"), ("make", "make"), ("model", "model"), ("mileage", "mileage"),
              ("primary_damage", "primary_damage"), ("market_value", "market_value"))
ROW_SOURCE = "vin-central"
VIN_RE = re.compile(r"^[A-Z0-9]{6,17}$")

#: What the Oracle used when a source is not in a field's order: last.
_DEFAULT_KEY = "*"


# ---------------------------------------------------------------------------------------------------------------------------- time
def parse_ts(v: Any) -> dt.datetime | None:
    """A timestamp from the view (a datetime, or the text jsonb keeps) as an aware UTC datetime; None when there is none or it is not one."""
    if v is None or v == "":
        return None
    if isinstance(v, dt.datetime):
        d = v
    else:
        try:
            d = dt.datetime.fromisoformat(str(v).strip().replace("Z", "+00:00"))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=dt.timezone.utc)
    return d.astimezone(dt.timezone.utc)


def iso_z(d: dt.datetime | None) -> str | None:
    """The platform's timestamp form: UTC, seconds, 'Z' (microseconds only when there are some)."""
    if d is None:
        return None
    d = d.astimezone(dt.timezone.utc)
    return d.strftime("%Y-%m-%dT%H:%M:%S") + (f".{d.microsecond:06d}" if d.microsecond else "") + "Z"


# ---------------------------------------------------------------------------------------------------------------------------- trust
@dataclass(frozen=True)
class TrustOrder:
    """Who to believe about what: field name -> sources best first, plus the order for any name not listed."""
    name: str
    by_field: dict[str, tuple[str, ...]]
    default: tuple[str, ...]

    def rank(self, field_name: str, source: str) -> int:
        order = self.by_field.get(field_name, self.default)
        return order.index(source) if source in order else len(order)


def trust_from_rows(order_name: str, rows: Iterable[tuple]) -> TrustOrder:
    """Rows (scope, key, rank, source) of v_source_trust_v1 for one order -> TrustOrder. Scope 'field' lists per name, 'default' the rest."""
    by_field: dict[str, list[tuple[int, str]]] = {}
    default: list[tuple[int, str]] = []
    for scope, key, rank, source in rows:
        if scope == "field":
            by_field.setdefault(key, []).append((int(rank), source))
        elif scope == "default":
            default.append((int(rank), source))
    return TrustOrder(order_name, {k: tuple(s for _, s in sorted(v)) for k, v in by_field.items()}, tuple(s for _, s in sorted(default)))


_TRUST_LOCK = threading.Lock()
_TRUST: tuple[float, TrustOrder] | None = None
_TRUST_TTL_S = 600.0


def load_trust(conn, order_name: str = "oracle") -> TrustOrder:
    with conn.cursor() as cur:
        cur.execute("SELECT scope, key, rank, source FROM public.v_source_trust_v1 WHERE order_name = %s AND scope IN ('field', 'default') "
                    "ORDER BY scope, key, rank", (order_name,))
        t = trust_from_rows(order_name, cur.fetchall())
    if not t.by_field or not t.default:
        raise RuntimeError(f"public.v_source_trust_v1 holds no usable order named {order_name!r}")
    return t


def trust(conn) -> TrustOrder | None:
    """The order the profile re-picks by (cached for ten minutes); None when VIN_TRUST_ORDER=vin-central (the view's own pick stands)."""
    global _TRUST
    name = config.get().trust_order
    if name != "oracle":
        return None
    now = time.monotonic()
    with _TRUST_LOCK:
        if _TRUST is not None and now - _TRUST[0] < _TRUST_TTL_S and _TRUST[1].name == name:
            return _TRUST[1]
    t = load_trust(conn, name)
    with _TRUST_LOCK:
        _TRUST = (now, t)
    return t


def reset_trust_cache() -> None:
    global _TRUST
    with _TRUST_LOCK:
        _TRUST = None


# ---------------------------------------------------------------------------------------------------------------------------- the profile
@dataclass
class Claim:
    source: str
    value: str | None
    observed_at: str | None = None        # UTC ISO 'Z'; None for the vehicles-row claim, which has no time of its own


@dataclass
class Field:
    name: str
    value: str | None
    source: str | None
    claims: list[Claim] = dc_field(default_factory=list)

    @property
    def disputed(self) -> bool:
        """More than one distinct non-empty value was reported."""
        seen = {(c.value or "").strip().lower() for c in self.claims if c.value}
        return len(seen) > 1

    def to_dict(self) -> dict:
        return {"name": self.name, "value": self.value, "source": self.source, "disputed": self.disputed,
                "claims": [{"source": c.source, "value": c.value, "observed_at": c.observed_at} for c in self.claims]}

    def picked_claim(self) -> Claim | None:
        """The claim the value came from: the first claim of the chosen source that says the chosen value."""
        for c in self.claims:
            if c.source == self.source and c.value == self.value:
                return c
        return None


@dataclass
class Profile:
    vin: str
    found: bool
    fields: dict[str, Field]
    make: str | None = None
    model: str | None = None
    year: int | None = None
    mileage_km: float | None = None
    damage: str | None = None
    is_car: bool = True
    not_a_car_reason: str = ""
    sources_seen: list[str] = dc_field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "vin": self.vin, "found": self.found,
            "make": self.make, "model": self.model, "year": self.year,
            "mileage_km": self.mileage_km, "damage": self.damage,
            "is_car": self.is_car, "not_a_car_reason": self.not_a_car_reason,
            "sources_seen": self.sources_seen,
            "fields": {k: v.to_dict() for k, v in self.fields.items()},
        }


def _pick(name: str, claims: list[Claim], order: TrustOrder) -> tuple[str | None, str | None]:
    ranked = sorted((c for c in claims if c.value not in (None, "")), key=lambda c: order.rank(name, c.source))
    return (ranked[0].value, ranked[0].source) if ranked else (None, None)


def profile_from_row(vin: str, row: dict, order: TrustOrder | None) -> Profile:
    """A Profile from one row of v_vehicle_profile_v1 (`row` maps column name -> value; `fields` is the parsed jsonb).

    `order` re-picks every field by the Oracle's trust order. With None the view's own pick (the order that wrote the stored row) stands.
    Claims are first sorted by source name, then by the order they have in the view (its id order): that is the order the Oracle read them in
    (`ORDER BY name, source`), and it decides ties between sources a list does not name.
    """
    vin = vin.strip().upper()
    grouped: dict[str, list[Claim]] = {}
    chosen: dict[str, tuple[str | None, str | None]] = {}
    seen: set[str] = set()
    for name, f in (row.get("fields") or {}).items():
        claims = [Claim(c.get("source"), c.get("value"), iso_z(parse_ts(c.get("observed_at")))) for c in (f.get("claims") or [])]
        claims.sort(key=lambda c: c.source or "")          # stable: equal sources keep the view's id order
        grouped[name] = claims
        chosen[name] = (f.get("value"), f.get("source"))
        seen.update(c.source for c in claims if c.source)
    for key, col in ROW_CLAIMS:
        v = row.get(col)
        if v not in (None, ""):
            grouped.setdefault(key, []).append(Claim(ROW_SOURCE, str(v), None))
    fields: dict[str, Field] = {}
    for name, claims in grouped.items():
        if order is None and name in chosen and chosen[name][1] is not None:
            value, source = chosen[name]
        else:
            value, source = _pick(name, claims, order or TrustOrder("none", {}, ()))
        fields[name] = Field(name=name, value=value, source=source, claims=claims)

    raw_make = fields["make"].value if "make" in fields else None
    miles = normalize.mileage(fields["mileage"].value if "mileage" in fields else None)
    year_raw = fields["year"].value if "year" in fields else None
    try:
        year = int(float(year_raw)) if year_raw else None
    except (TypeError, ValueError):
        year = None
    raw_model = fields["model"].value if "model" in fields else None
    # The model places an ambiguous make code (Copart's MERC is Mercury, not Mercedes), and the make and year find the unit whose name the model takes.
    canon_make = normalize.make(raw_make, raw_model)
    car, why = normalize.is_car(canon_make)
    return Profile(
        vin=vin, found=True, fields=fields,
        make=canon_make,
        model=normalize.model(raw_model, canon_make, year),
        year=year,
        mileage_km=normalize.to_km(miles),
        damage=(fields["primary_damage"].value if "primary_damage" in fields else None),
        is_car=car, not_a_car_reason=why,
        sources_seen=sorted(seen),
    )


# ---------------------------------------------------------------------------------------------------------------------------- the database
_PROFILE_SQL = ("SELECT vin, year, make, model, mileage, primary_damage, market_value, fields "
                "FROM public.v_vehicle_profile_v1 WHERE vin = %s")


def fetch_profile(conn, vin: str) -> Profile | None:
    """Everything vin-central knows about this VIN, resolved and attributed; None when the VIN has no vehicles row."""
    vin = vin.strip().upper()
    with conn.cursor() as cur:
        cur.execute(_PROFILE_SQL, (vin,))
        r = cur.fetchone()
        if r is None:
            return None
        row = dict(zip([d.name for d in cur.description], r))
    return profile_from_row(vin, row, trust(conn))


def resolve(vin: str) -> Profile | None:
    """The profile through the pooled read-only connection (see db.ReadPool); raises psycopg.OperationalError when Postgres is unreachable."""
    return db.pool().call(lambda conn: fetch_profile(conn, vin))


@dataclass(frozen=True)
class Lot:
    source: str                       # 'copart' | 'iaai'
    imported_at: dt.datetime | None   # when the row was first created (not "last seen")
    auction_at: dt.datetime | None    # parsed from the printed text; None when not understood


def fetch_lots(conn, vin: str) -> list[Lot]:
    """Every Copart and IAAI lot of the VIN, newest import first (public.v_lots; the auction time is parsed from the text by the view's functions)."""
    with conn.cursor() as cur:
        cur.execute("SELECT source, imported_at, auction_at FROM public.v_lots WHERE vin = %s ORDER BY imported_at DESC NULLS LAST", (vin.strip().upper(),))
        return [Lot(r[0], parse_ts(r[1]), parse_ts(r[2])) for r in cur.fetchall()]


def resolve_with_lots(vin: str) -> tuple[Profile | None, list[Lot]]:
    """The profile and the VIN's lots from one connection checkout (the bid decision needs both)."""
    def run(conn):
        p = fetch_profile(conn, vin)
        return p, (fetch_lots(conn, vin) if p is not None else [])
    return db.pool().call(run)
