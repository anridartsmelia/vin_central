#!/usr/bin/env python3
"""What a NEW Python service (role vin_models or vin_batch) sees when it connects to the scratch cluster.

The DSN is read from an env FILE (--env-file, --key), never from argv, and is never printed. Optional --host overrides the host of the
DSN (a socket directory), which is how a service would use the unix socket. Prints one JSON line:
  {"connected": bool, "user": str|null, "reads_vehicles": bool|null, "users_denied": bool|null, "error": str|null}
Exit 0 when it connected, 1 otherwise. Runs only on the GPU host (psycopg 3 from the Oracle venv).
"""
import argparse
import json
import sys

sys.dont_write_bytecode = True


def envfile(path, key):
    with open(path) as fh:
        for line in fh:
            if line.startswith(key + "="):
                return line.split("=", 1)[1].strip()
    raise SystemExit("key %s not in %s" % (key, path))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--env-file", required=True)
    ap.add_argument("--key", required=True)
    ap.add_argument("--host", default=None)
    ap.add_argument("--timeout", type=int, default=5)
    a = ap.parse_args()
    import psycopg
    out = {"connected": False, "user": None, "reads_vehicles": None, "users_denied": None, "error": None}
    dsn = envfile(a.env_file, a.key)
    kw = {"connect_timeout": a.timeout}
    if a.host:
        kw["host"] = a.host
    try:
        with psycopg.connect(dsn, **kw) as c:
            out["connected"] = True
            cur = c.cursor()
            cur.execute("SELECT current_user")
            out["user"] = cur.fetchone()[0]
            cur.execute("SELECT count(*) FROM public.vehicles")
            out["reads_vehicles"] = cur.fetchone()[0] > 0
            c.rollback()
            try:
                cur.execute("SELECT 1 FROM public.users LIMIT 1")
                out["users_denied"] = False
            except psycopg.errors.InsufficientPrivilege:
                out["users_denied"] = True
                c.rollback()
    except Exception as e:  # noqa: BLE001
        first = str(e).strip().splitlines()[0] if str(e).strip() else type(e).__name__
        out["error"] = first[:300]
    print(json.dumps(out))
    return 0 if out["connected"] else 1


if __name__ == "__main__":
    sys.exit(main())
