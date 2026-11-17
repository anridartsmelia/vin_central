"""Pointer flip and flip-back on REAL registered data (verification), on a scratch database, never on vin_central_stage.

The scratch database already holds the adopted stage data root (set A: what the library serves). This script adds two more real
combinations of registered directories:

  B  the same derived, central and reference as A, with the OLDER warehouse snapshot 2026-09-28 (a different set identity that
     passes the real gates), used to move the pointer A -> B -> A -> B -> A;
  C  the OLDER derived and warehouse snapshots of 2026-09-28 with the same central: the real gates must REFUSE it (a downgrade,
     and the older derived directory has none of the unit-grain backtest tables of the newer one).

The real integrity, freshness and rowcount gates run over the real hashes; the golden gate is a stub here (the real golden
measurement is run by the CI step on the stage database, and neither B nor C is what the library serves, so the real gate would
refuse them, which is correct). CURRENT.json is NOT written (mirror=False): the data root belongs to the stage pointer.

    DATABASE_URL_BATCH=... python -m platform_models.registry.tests.flip_real --root ~/platform/data --dbname p13_scratch
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys

import psycopg

from platform_models.registry import db, promote
from platform_models.registry.tests import helpers as H


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--dbname", required=True)
    a = ap.parse_args()
    if a.dbname == "vin_central_stage":
        print("refusing: this script moves the pointer; it runs on a scratch database only")
        return 2
    ac = db.connect(dbname=a.dbname, require_port=5434, autocommit=True)
    lis = psycopg.connect(db.make_conninfo(os.environ["DATABASE_URL_BATCH"], dbname=a.dbname), autocommit=True)
    lis.execute("LISTEN serving_changed")
    fails: list[str] = []

    def check(name: str, cond: bool, detail: str = "") -> None:
        print(("ok:   " if cond else "FAIL: ") + name + (f"  [{detail}]" if detail else ""))
        if not cond:
            fails.append(name)

    with ac.cursor() as cur:
        cur.execute("SELECT id FROM models.snapshot_set ORDER BY id DESC LIMIT 1")
        A = cur.fetchone()["id"]
        cur.execute("SELECT warehouse_id, central_id, derived_id, reference_hash FROM models.snapshot_set WHERE id = %s", (A,))
        base = cur.fetchone()
        cur.execute("SELECT id, kind FROM models.snapshot WHERE label = '2026-09-28T13-47Z' AND kind IN ('warehouse', 'derived')")
        old = {r["kind"]: r["id"] for r in cur.fetchall()}
        check("the older warehouse and derived snapshots are registered", sorted(old) == ["derived", "warehouse"], str(old))
        ins = ("INSERT INTO models.snapshot_set (warehouse_id, central_id, derived_id, reference_hash, note) VALUES (%s,%s,%s,%s,%s) RETURNING id")
        cur.execute(ins, (old["warehouse"], base["central_id"], base["derived_id"], base["reference_hash"], "P1.3 CI: real combination B (older warehouse snapshot)"))
        B = cur.fetchone()["id"]
        cur.execute(ins, (old["warehouse"], base["central_id"], old["derived"], base["reference_hash"], "P1.3 CI: real combination C (older derived and warehouse)"))
        C = cur.fetchone()["id"]
    print(f"set A (what the library serves) = #{A}; B (older warehouse) = #{B}; C (older derived and warehouse) = #{C}")
    today = dt.date(2026, 10, 20)
    stub = H.fake_golden()
    P = lambda sid, **kw: promote.promote(a.root, sid, params=kw.pop("params", promote.GateParams(today=today)), golden_runner=stub, conn=ac,  # noqa: E731
                                          actor="flip-real", mirror=False, **kw)
    ptr = lambda: {k: v["snapshot_set_id"] for k, v in db.get_pointer(ac.cursor()).items()}  # noqa: E731

    r = P(A)
    check("promote A (real integrity, freshness, rowcount over real hashes)", r["action"] == "promoted" and ptr() == {"serving": A},
          ", ".join(f"{k} {v['seconds']}s" for k, v in r["gates"].items()))
    check("the rowcount gate counted real tables", r["gates"]["rowcount"]["tables"] > 20, f"{r['gates']['rowcount']['tables']} tables, {r['gates']['rowcount']['rows']} rows")
    try:
        P(C)
        check("promote C is refused as a downgrade", False)
    except promote.GateFailed as e:
        check("promote C is refused as a downgrade (freshness gate)", e.gate == "freshness" and "downgrade" in str(e), str(e)[:150])
    try:
        P(C, params=promote.GateParams(today=today, allow_older=True, max_shrink=0.95))
        check("promote C is refused on rows even when the downgrade is allowed", False)
    except promote.GateFailed as e:
        check("promote C is refused on rows even when the downgrade is allowed (rowcount gate)", e.gate == "rowcount" and "disappeared" in str(e), str(e)[:150])
    check("a refusal moved nothing", ptr() == {"serving": A})
    r = P(B)
    check("promote B (same derived and central, another warehouse snapshot)", r["action"] == "promoted" and ptr() == {"serving": B, "previous": A},
          f"rowcount compared with set {r['gates']['rowcount']['compared_with']}")
    rb = promote.rollback(a.root, conn=ac, actor="flip-real", mirror=False)
    check("rollback: back to A", (rb["serving"], rb["previous"]) == (A, B) and ptr() == {"serving": A, "previous": B})
    rb = promote.rollback(a.root, conn=ac, actor="flip-real", mirror=False)
    check("rollback again: forward to B", ptr() == {"serving": B, "previous": A})
    rb = promote.rollback(a.root, conn=ac, actor="flip-real", mirror=False)
    check("and back to A", ptr() == {"serving": A, "previous": B})
    with ac.cursor() as cur:
        cur.execute("SELECT id, status FROM models.snapshot_set WHERE id IN (%s, %s, %s) ORDER BY id", (A, B, C))
        st = {r["id"]: r["status"] for r in cur.fetchall()}
    check("statuses follow the pointer (A serving, B retired, C still a candidate)", st == {A: "serving", B: "retired", C: "candidate"}, str(st))
    notes = [json.loads(n.payload) for n in lis.notifies(timeout=2.0)]
    # A: 1 (serving insert); B: 2 (previous insert, serving update); three rollbacks: 2 each
    check("NOTIFY serving_changed fired once per pointer row change (1 + 2 + 3 x 2 = 9)", len(notes) == 9, f"{len(notes)} notifications")
    check("the last notification names set A as serving", bool(notes) and notes[-1] == {"name": "serving", "snapshot_set_id": A}, str(notes[-1:] if notes else None))
    ac.close()
    lis.close()
    print("flip_real: " + ("ALL OK" if not fails else "FAILED: " + ", ".join(fails)))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
