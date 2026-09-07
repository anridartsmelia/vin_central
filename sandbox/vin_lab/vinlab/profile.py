"""Build a single vehicle profile by gathering every source for a VIN.

Read-only against the platform database. The profile is the *only* thing the
model ever sees — everything here is normalised, compact structured data, never
raw payloads. That keeps the prompt small and the facts auditable.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

import psycopg
from psycopg.rows import dict_row


@dataclass
class SourceStatus:
    name: str
    present: bool
    detail: str = ""


@dataclass
class VehicleProfile:
    vin: str
    year: int | None = None
    make: str | None = None
    model: str | None = None
    odometer_raw: str | None = None
    odometer_miles: int | None = None
    damage_raw: list[str] = field(default_factory=list)
    title_codes: list[str] = field(default_factory=list)
    lots: list[dict] = field(default_factory=list)
    sale_history: list[dict] = field(default_factory=list)
    attributes: dict[str, Any] = field(default_factory=dict)
    photo_urls: list[str] = field(default_factory=list)
    carfax_ref: str | None = None
    carfax_markdown: str | None = None
    sources: list[SourceStatus] = field(default_factory=list)

    @property
    def name(self) -> str:
        parts = [str(self.year or ""), self.make or "", self.model or ""]
        return " ".join(p for p in parts if p) or "Unknown vehicle"

    def coverage(self) -> str:
        """Human-readable data coverage — goes straight into the report."""
        return " · ".join(
            f"{s.name}{'' if s.present else ' ✗'}{(' ' + s.detail) if s.detail else ''}"
            for s in self.sources
        )

    def for_model(self) -> dict:
        """The compact view handed to Claude. Deliberately excludes raw
        payloads and photo URLs (images are attached as image blocks)."""
        return {
            "vin": self.vin,
            "vehicle": self.name,
            "year": self.year,
            "make": self.make,
            "model": self.model,
            "odometer_raw": self.odometer_raw,
            "odometer_miles": self.odometer_miles,
            "damage_codes_raw": self.damage_raw,
            "title_codes": self.title_codes,
            "auction_lots": self.lots,
            "sale_history": self.sale_history,
            "attributes": self.attributes,
            "photo_count": len(self.photo_urls),
            "carfax_available": bool(self.carfax_markdown),
        }


def _miles(raw: str | None) -> int | None:
    """'70,123 mi' / '1,234' -> 70123. Kilometres converted to miles."""
    if not raw:
        return None
    digits = "".join(c for c in str(raw) if c.isdigit())
    if not digits:
        return None
    n = int(digits)
    return round(n / 1.609) if "km" in str(raw).lower() else n


def gather(vin: str, database_url: str) -> VehicleProfile:
    vin = vin.strip().upper()
    p = VehicleProfile(vin=vin)

    with psycopg.connect(database_url, row_factory=dict_row) as conn:
        v = conn.execute(
            "SELECT year, make, model, mileage, primary_damage FROM vehicles WHERE vin=%s",
            (vin,),
        ).fetchone()
        if v:
            p.year, p.make, p.model = v["year"], v["make"], v["model"]
            p.odometer_raw = v["mileage"]
            if v["primary_damage"]:
                p.damage_raw.append(v["primary_damage"])

        # ---- Copart ----
        copart = conn.execute(
            "SELECT lot_number, damage, odometer, title_code, current_bid,"
            "       est_retail_value, sale_date, sale_name"
            "  FROM copart_lots WHERE vin=%s",
            (vin,),
        ).fetchall()
        for r in copart:
            p.lots.append({"source": "copart", **{k: r[k] for k in r if r[k] is not None}})
            if r["damage"]:
                p.damage_raw.append(r["damage"])
            if r["title_code"]:
                p.title_codes.append(r["title_code"])
            p.odometer_raw = p.odometer_raw or r["odometer"]
        p.sources.append(SourceStatus("copart", bool(copart), f"{len(copart)} lot(s)"))

        # ---- IAAI ----
        iaai = conn.execute(
            "SELECT stock_number, primary_damage, secondary_damage, odometer,"
            "       title_document, branch, auction_date"
            "  FROM iaai_lots WHERE vin=%s",
            (vin,),
        ).fetchall()
        for r in iaai:
            p.lots.append({"source": "iaai", **{k: r[k] for k in r if r[k] is not None}})
            for key in ("primary_damage", "secondary_damage"):
                if r[key]:
                    p.damage_raw.append(r[key])
            if r["title_document"]:
                p.title_codes.append(r["title_document"])
            p.odometer_raw = p.odometer_raw or r["odometer"]
        p.sources.append(SourceStatus("iaai", bool(iaai), f"{len(iaai)} lot(s)"))

        # ---- API Auctions: sale history + photos ----
        apia = conn.execute(
            "SELECT raw FROM apiauctions_records WHERE vin=%s ORDER BY id DESC", (vin,)
        ).fetchall()
        for row in apia:
            for rec in (row["raw"] or [])[:5]:
                if not isinstance(rec, dict):
                    continue
                sale = {
                    k: rec.get(k)
                    for k in ("sale_date", "price", "final_bid", "odometer",
                              "damage_pr", "damage_sec", "status", "site")
                    if rec.get(k) is not None
                }
                if sale:
                    p.sale_history.append(sale)
                photos = ((rec.get("car_photo") or {}).get("photo")) or []
                p.photo_urls.extend([u for u in photos if isinstance(u, str)])
        p.sources.append(
            SourceStatus("apiauctions", bool(apia),
                         f"{len(p.sale_history)} sale(s), {len(p.photo_urls)} photo(s)")
        )

        # ---- AutoHelperBot: more photos ----
        ahb = conn.execute(
            "SELECT raw, photo_count FROM autohelperbot_records WHERE vin=%s ORDER BY id DESC",
            (vin,),
        ).fetchall()
        for row in ahb:
            p.photo_urls.extend(
                [u for u in ((row["raw"] or {}).get("photos") or []) if isinstance(u, str)]
            )
        p.sources.append(SourceStatus("autohelperbot", bool(ahb),
                                      f"{sum(r['photo_count'] or 0 for r in ahb)} photo(s)"))

        # ---- CarFax: storage ref only; conversion happens in media.py ----
        cf = conn.execute(
            "SELECT status, file_path FROM carfax_reports"
            " WHERE vin=%s AND status='Success' ORDER BY fetched_at DESC LIMIT 1",
            (vin,),
        ).fetchone()
        if cf:
            p.carfax_ref = cf["file_path"]
        p.sources.append(SourceStatus("carfax", bool(cf), "report on file" if cf else ""))

        # ---- Provenance attributes: canonical value per field ----
        attrs = conn.execute(
            "SELECT name, value, unit, source FROM vehicle_attributes"
            " WHERE vin=%s ORDER BY name, id",
            (vin,),
        ).fetchall()
        for a in attrs:
            # First writer per name wins — attribute-priority already ordered them.
            p.attributes.setdefault(
                a["name"],
                {"value": a["value"], "unit": a["unit"], "source": a["source"]},
            )
        p.sources.append(SourceStatus("attributes", bool(attrs), f"{len(attrs)} field(s)"))

    # De-duplicate while preserving order.
    p.damage_raw = list(dict.fromkeys(d for d in p.damage_raw if d))
    p.title_codes = list(dict.fromkeys(t for t in p.title_codes if t))
    p.photo_urls = list(dict.fromkeys(p.photo_urls))
    p.odometer_miles = _miles(p.odometer_raw)
    return p


def profile_json(p: VehicleProfile) -> str:
    """Stable serialisation — sorted keys so the prompt prefix can be cached."""
    return json.dumps(p.for_model(), indent=2, sort_keys=True, default=str)
