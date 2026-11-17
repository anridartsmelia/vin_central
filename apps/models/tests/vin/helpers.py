"""Shared helpers tests. RUN ON THE GPU HOST ONLY (venv ~/platform/venv-models; PYTHONPATH = the release's apps/models and the staged lab).

    ORACLE_TRUST             the Oracle's per-field trust order (vinoracle/resolve.py TRUST and DEFAULT_ORDER), copied here as the reference the picks are checked against
    view_row(...)            a row of public.v_vehicle_profile_v1 built by hand: claims per field with source, value and observed_at
    oracle_profile(...)      the Oracle's own algorithm (resolve.profile, claims in, picks out) as a reference implementation on the same claims
    est(...)                 an estimate shaped like the library's answer (the fields the router reads), with switches for repair, engine coverage, validation
    ready_store()            put a serving set and a store stub into hotswap.HOLDER so readiness and meta work without a database or a demand-lab build
    vin_app()                the production middleware, error handlers and gate around the REAL /m/vin router, with a signed-assertion client
"""
from __future__ import annotations

import datetime as dt
from pathlib import Path

from tests.server import helpers as sh

ORACLE_TRUST: dict[str, list[str]] = {
    "year": ["nhtsa", "apiauctions", "copart", "iaai", "autohelperbot"],
    "make": ["nhtsa", "apiauctions", "copart", "iaai", "autohelperbot"],
    "model": ["nhtsa", "apiauctions", "copart", "iaai", "autohelperbot"],
    "fuel": ["nhtsa", "apiauctions", "iaai", "autohelperbot"],
    "body": ["nhtsa", "apiauctions", "autohelperbot"],
    "displacement": ["nhtsa"],
    "drive": ["nhtsa"],
    "transmission": ["nhtsa", "autohelperbot"],
    "mileage": ["copart", "iaai", "apiauctions", "autohelperbot"],
    "primary_damage": ["copart", "iaai", "apiauctions", "autohelperbot"],
    "secondary_damage": ["copart", "iaai", "apiauctions", "autohelperbot"],
    "title": ["copart", "iaai", "apiauctions"],
    "current_bid": ["copart", "apiauctions"],
    "market_value": ["apiauctions", "copart", "autohelperbot"],
    "cost_of_repair": ["autohelperbot"],
    "location": ["copart", "iaai", "apiauctions"],
    "sale_date": ["copart", "iaai", "autohelperbot"],
}
ORACLE_DEFAULT = ["nhtsa", "copart", "iaai", "apiauctions", "autohelperbot", "carfax"]


def oracle_trust_order():
    from platform_models.server.vin import resolver
    rows = [("field", k, i + 1, s) for k, v in ORACLE_TRUST.items() for i, s in enumerate(v)]
    rows += [("default", "*", i + 1, s) for i, s in enumerate(ORACLE_DEFAULT)]
    return resolver.trust_from_rows("oracle", rows)


def view_row(vin="4T1BF1FK2EU336816", claims=None, **cols):
    """claims: {name: [(source, value, observed_at_text_or_None), ...]} -> a row dict like the view returns (the view's own pick is the first non-empty claim)."""
    fields = {}
    for name, cl in (claims or {}).items():
        cs = [{"source": s, "value": v, "unit": None, "field_kind": "x", "rank": 1, "observed_at": o} for s, v, o in cl]
        first = next((c for c in cs if c["value"] not in (None, "")), None)
        fields[name] = {"name": name, "value": first["value"] if first else None, "source": first["source"] if first else None,
                        "unit": None, "field_kind": "x", "observed_at": first["observed_at"] if first else None, "disputed": False, "claims": cs}
    row = {"vin": vin, "year": None, "make": None, "model": None, "mileage": None, "primary_damage": None, "market_value": None, "fields": fields}
    row.update(cols)
    return row


def oracle_profile_dict(vin, attrs, row):
    """vinoracle.resolve.profile's pick and dispute logic on the same inputs: attrs = [(name, source, value)] ordered by (name, source), row = the vehicles columns.

    Returns {name: (value, source, disputed, [(source, value)...])}."""
    grouped: dict[str, list[tuple[str, str | None]]] = {}
    for name, source, value in attrs:
        grouped.setdefault(name, []).append((source, value))
    for k, col in (("year", "year"), ("make", "make"), ("model", "model"), ("mileage", "mileage"), ("primary_damage", "primary_damage"), ("market_value", "market_value")):
        if row.get(col) not in (None, ""):
            grouped.setdefault(k, []).append(("vin-central", str(row[col])))
    out = {}
    for name, claims in grouped.items():
        order = ORACLE_TRUST.get(name, ORACLE_DEFAULT)
        ranked = sorted((c for c in claims if c[1] not in (None, "")), key=lambda c: order.index(c[0]) if c[0] in order else len(order))
        value, source = (ranked[0][1], ranked[0][0]) if ranked else (None, None)
        seen = {(v or "").strip().lower() for _, v in claims if v}
        out[name] = (value, source, len(seen) > 1, claims)
    return out


# ---------------------------------------------------------------------------------------------------------------------- an estimate
def est(*, repair=None, usable=None, max_bid=1628, before=2128, unit="TOYOTA Camry [XV50]", generation="XV50", unit_sales=900, engine_issued=False,
        engine_central=None, engine_low=None, covered=True, auction_provisional=True, resale_provisional=False, warming=False, flags=None, rough=None,
        derived="2026-10-11T09-07Z", central="2026-10-19T00-56Z", resale_median=6410):
    usable = (repair is not None) if usable is None else usable
    mb = {"max_bid": max_bid if usable else None, "usable": usable, "months_to_sell": 3.2, "before_repair": before,
          "blocking": [] if usable else ["No repair figure: vin-central has none for this car and none was entered. Enter one, or the bid is not usable."],
          "policy": {"capital_rate": 0.18, "margin_pct": 0.12, "risk_factor": 1.0, "repair_contingency": 500.0, "carry_in_bid": False,
                     "destination": "Georgia"},
          "holding": {"cost": 400, "months": 5.8, "span": "auction to sale", "rate": 0.18, "in_bid": False, "note": "x"},
          "landed_unit": unit}

    def target(name, provisional=False, champion=True):
        t = {"target": name, "ok": True, "data": {"rows": 1000}, "backtest": {"rows": 33275 if name == "resale" else 92, "splits": 17 if name == "resale" else 1,
                                                                            "provisional": "No valid test block" if provisional else None},
             "champion": ({"approach": "blend", "median": resale_median, "q": {"q25": 5900},
                           "at_sale": {"median": resale_median, "q": {"q25": 5900}}, "at_arrival": {"median": resale_median + 100, "q": {"q25": 6000}}} if champion else None)}
        return t
    res = target("resale", resale_provisional)
    res.update({"identity": {"unit": unit, "generation": generation, "unit_sales": unit_sales},
                "sale": {"date": "2027-04-15", "days": 177.0, "auction_date": "2026-10-20"}, "arrival": {"date": "2026-12-01", "days": 43.0},
                "path": {"months": ["2026-11-01", "2026-12-01"], "champion": {"approach": "blend", "median": [6400, 6300]}}})
    if warming:
        res = {"target": "resale", "ok": False, "warming": True, "reason": "fitting"}
    return {"ok": True, "as_of": "2026-10-20", "inputs": {"derived": derived, "central": central},
            "car": {"vin": "4T1BF1FK2EU336816", "make": "TOYOTA", "model": "Camry", "year": 2014},
            "resolution": {"found": True, "is_car": True, "refused": None, "overrides": [], "notes": []},
            "targets": {"resale": res, "new": target("new"), "auction": target("auction", auction_provisional)},
            "repair": {"value": repair, "source": "you entered it" if repair is not None else None},
            "max_bid": mb, "deal": {"ok": True, "rough": rough or []},
            "price_engine": {"issued": engine_issued, "central": engine_central, "low": engine_low, "flags": flags or []},
            "price_engine_coverage": {"covered": covered, "code": None if covered else "thin_data", "reason": None if covered else "Too few sales for this unit."},
            "warming": warming}


# ---------------------------------------------------------------------------------------------------------------------- process state
def ready_store(asof="2026-10-12", set_id=1, label="2026-10-11T09-07Z"):
    """A serving set and a store stub (enough for readiness, facts headers and meta). Returns an undo function."""
    from platform_models.server import hotswap
    old = (hotswap.HOLDER.store, hotswap.HOLDER.target)
    hotswap.HOLDER.store = {"manifest": {"asof": asof}, "panel": {}, "price_sales": None}
    hotswap.HOLDER.target = hotswap.ServingTarget(set_id=set_id, derived_label=label, derived_path=Path("/nonexistent/derived"))

    def undo():
        hotswap.HOLDER.store, hotswap.HOLDER.target = old
    return undo


def vin_app(limiter=None):
    """The production stack around the real /m/vin router. Returns (TestClient, call) where call(path, role, **query) signs an assertion and returns (response, rid)."""
    from fastapi.testclient import TestClient
    from platform_models.server import identity
    from platform_models.server.vin import router
    priv, entry = sh.make_keypair("vin-nest-202610")
    identity.KEYRING.keys = identity.parse_trusted_keys(entry)
    app = sh.toy_app(extra_routes=[lambda r: r.include_router(router, prefix="/m/vin")], limiter=limiter)
    client = TestClient(app, raise_server_exceptions=False)

    def call(path, role="expert", *, rid=None, **kw):
        rid = rid or sh.new_rid()
        headers = {"X-Request-Id": rid}
        if role:
            headers["X-Platform-Identity"] = sh.sign(priv, sh.claims(rid, role=role))
        headers.update(kw.pop("headers", {}))
        return client.get(path, headers=headers, **kw), rid
    return client, call


validate = sh.validate
new_rid = sh.new_rid


def validate_ref(schema_file: str, fragment: str, body) -> list[str]:
    """Errors of `body` against ONE definition of a contract schema, e.g. validate_ref('verdict.schema.json', '#/$defs/liveBid', body). [] when valid or when the contracts are not in this release."""
    import json
    if not sh.SCHEMAS.exists():
        return []
    import jsonschema
    from referencing import Registry, Resource
    resources = []
    for f in sh.SCHEMAS.glob("*.schema.json"):
        doc = json.loads(f.read_text())
        resources.append((doc["$id"], Resource.from_contents(doc)))
    reg = Registry().with_resources(resources)
    base = json.loads((sh.SCHEMAS / schema_file).read_text())["$id"]
    v = jsonschema.Draft202012Validator({"$ref": base + fragment}, registry=reg)
    return [f"{'/'.join(map(str, e.path))}: {e.message}" for e in v.iter_errors(body)]
UTC = dt.timezone.utc


def ts(y, mo, d, h=0, mi=0):
    return dt.datetime(y, mo, d, h, mi, tzinfo=UTC)
