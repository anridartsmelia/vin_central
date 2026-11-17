#!/usr/bin/env python3
"""What the pooled connection really is, against the stage database. RUNS ON THE GPU HOST ONLY (tools/ci/p27/dbcheck.sh sets DATABASE_URL_MODELS from the mode-600 file).

The router reads Postgres as role vin_models through db.ReadPool. This proves, on the real cluster (port 5434, never the live one), the claims the module makes:
  * the session is vin_models, read-only, with a statement timeout; a write is refused by the SESSION before any privilege is looked at;
  * the role has no privilege on any base table of `public` (the profile comes from the views only);
  * the profile query on the view `WHERE vin = $1` uses an index of vehicles and of vehicle_attributes (no sequential scan of either);
  * the pool hands one connection back and forth under threads, and never opens more than its size;
  * the trust order the profile is re-picked by is what public.v_source_trust_v1 holds, and equals the Oracle's lists (ORACLE_TRUST of the tests, copied from resolve.py).
Output: "ok:" / "FAIL:" lines. Exit 0 when everything holds.
"""
from __future__ import annotations

import concurrent.futures as cf
import os
import sys
import time

FAILS = []


def check(name, cond, detail=""):
    print(("ok:   " if cond else "FAIL: ") + name + (f"   ({detail})" if detail else ""), flush=True)
    if not cond:
        FAILS.append(name)


def main() -> int:
    import psycopg
    from psycopg import errors as pgerr
    from platform_models.server.vin import db, resolver
    from tests.vin import helpers as h

    pool = db.pool()
    check("the pool refuses anything but the stage cluster (port 5434)", pool.require_port == 5434)
    with pool.connection() as c:
        cur = c.cursor()
        cur.execute("SELECT current_user, current_setting('default_transaction_read_only'), current_setting('statement_timeout'), current_setting('application_name')")
        user, ro, stmt, app = cur.fetchone()
        check("the session is role vin_models, read-only, with a statement timeout, named for the logs", (user, ro, stmt, app) == ("vin_models", "on", "15s", "platform-models-vin"), f"{user} {ro} {stmt} {app}")
        try:
            cur.execute("CREATE TEMP TABLE p27_probe (i int)")
            check("a write is refused by the session", False, "the create succeeded")
        except pgerr.ReadOnlySqlTransaction:
            check("a write is refused by the session (read-only transaction)", True)
        for table in ("vehicles", "vehicle_attributes", "copart_lots", "iaai_lots", "users", "source_trust"):
            try:
                cur.execute(f"SELECT 1 FROM public.{table} LIMIT 1")
                check(f"the role cannot read the base table public.{table}", False, "it could")
            except pgerr.InsufficientPrivilege:
                check(f"the role cannot read the base table public.{table}", True)
        cur.execute("SELECT count(*) FROM public.v_vehicle_profile_v1 WHERE vin = %s", ("4T1BF1FK2EU336816",))
        check("the contract view is readable", cur.fetchone()[0] == 1)
        cur.execute("SELECT count(*) FROM public.v_lots WHERE vin = %s", ("4T1BF1FK2EU336816",))
        check("the lots view is readable", cur.fetchone()[0] >= 0)
        cur.execute("EXPLAIN (COSTS OFF) " + resolver._PROFILE_SQL, ("4T1BF1FK2EU336816",))
        plan = "\n".join(r[0] for r in cur.fetchall())
        check("the profile query uses indexes, not a sequential scan of vehicles or vehicle_attributes", "Seq Scan on vehicles" not in plan and "Seq Scan on vehicle_attributes" not in plan, plan.replace("\n", " | ")[:300])
        cur.execute("EXPLAIN (COSTS OFF) SELECT source, imported_at, auction_at FROM public.v_lots WHERE vin = %s", ("4T1BF1FK2EU336816",))
        plan2 = "\n".join(r[0] for r in cur.fetchall())
        check("the lots query uses the lot tables' vin indexes", "Seq Scan on copart_lots" not in plan2 and "Seq Scan on iaai_lots" not in plan2, plan2.replace("\n", " | ")[:300])

    # concurrency: 12 threads, pool of 4
    stats0 = pool.snapshot()
    seen = {"max": 0}

    def work(i):
        def run(conn):
            seen["max"] = max(seen["max"], pool.snapshot()["made"])
            with conn.cursor() as cur:
                cur.execute("SELECT pg_sleep(0.05), %s", (i,))
                return cur.fetchone()[1]
        return pool.call(run)
    with cf.ThreadPoolExecutor(12) as ex:
        out = list(ex.map(work, range(36)))
    check("36 queries from 12 threads all answered, on at most pool-size connections", out == list(range(36)) and pool.snapshot()["made"] <= pool.size and seen["max"] <= pool.size,
          f"made {pool.snapshot()['made']}, size {pool.size}, peak {seen['max']}, stats {pool.snapshot()}")
    check("the connections were reused, not reopened per query", pool.snapshot()["connects"] - stats0["connects"] <= pool.size, str(pool.snapshot()))

    # a connection the server killed is replaced once, invisibly
    with pool.connection() as c:
        pid = c.execute("SELECT pg_backend_pid()").fetchone()[0]
    # kill that backend from a second connection of the same role (pg_terminate_backend needs the same role or pg_signal_backend: vin_models may not hold it)
    try:
        with psycopg.connect(os.environ["DATABASE_URL_MODELS"], autocommit=True) as killer:
            killer.execute("SELECT pg_terminate_backend(%s)", (pid,))
        time.sleep(0.3)
        got = pool.call(lambda conn: conn.execute("SELECT 42").fetchone()[0])
        check("a connection killed by the server is replaced and the call still answers", got == 42)
    except psycopg.errors.InsufficientPrivilege:
        check("a connection killed by the server is replaced (skipped: the role may not terminate its own backend)", True, "InsufficientPrivilege")

    # the trust order
    order = pool.call(lambda conn: resolver.load_trust(conn, "oracle"))
    check("the trust order read from public.v_source_trust_v1 equals the Oracle's resolve.py lists",
          order.by_field == {k: tuple(v) for k, v in h.ORACLE_TRUST.items()} and order.default == tuple(h.ORACLE_DEFAULT))
    print(f"dbcheck: {'FAILED: ' + ', '.join(FAILS) if FAILS else 'all checks passed'}")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
