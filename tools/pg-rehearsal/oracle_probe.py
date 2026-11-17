#!/usr/bin/env python3
"""The OLD Oracle's own database code, run against the scratch cluster with its COMMITTED default DSN.

Why not start the Oracle app: vinoracle.api registers a startup hook (estimate.warm_async) that loads or refits the demand-lab models,
and the demandlab library in the Oracle venv resolves its data directory INSIDE THE LIVE TREE (plan P1.4). Starting it here could write
live fits. So this probe imports only vinoracle.sources (pandas and psycopg, nothing else), exactly as the live Oracle does, and calls
the function the live /api/health calls: sources.health().

The DSN is the one committed in sources.py. It is read from the source text (never typed here, never printed) and only its PORT is
changed from the live 5432 to the scratch 5433, because the code has no other way to be pointed elsewhere (VIN_CENTRAL_DSN is the
override it offers, and that is how the port is set). Nothing in this file can reach port 5432.

  oracle_probe.py --src DIR_WITH_vinoracle_COPY
Prints one JSON line: {"ok": bool, "vehicles": int, "error": str|null, "user": str, "port": int}. Exit 0 when the vin-central half is up.
"""
import argparse
import json
import os
import re
import sys

sys.dont_write_bytecode = True
os.environ["PYTHONDONTWRITEBYTECODE"] = "1"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="directory that CONTAINS the copied vinoracle package")
    ap.add_argument("--port", type=int, default=5433)
    a = ap.parse_args()
    if a.port != 5433:
        raise SystemExit("the rehearsal probe only ever targets the scratch port 5433")
    text = open(os.path.join(a.src, "vinoracle", "sources.py")).read()
    m = re.search(r'"VIN_CENTRAL_DSN",\s*"([^"]+)"', text)
    if not m:
        raise SystemExit("no committed default DSN found in sources.py")
    dsn = re.sub(r"\bport=\d+", "port=%d" % a.port, m.group(1))
    if "port=%d" % a.port not in dsn:
        dsn += " port=%d" % a.port
    user = (re.search(r"\buser=(\S+)", dsn) or [None, "?"])[1]
    os.environ["VIN_CENTRAL_DSN"] = dsn
    os.environ["DEMAND_LAB_SNAPSHOT"] = "p17-rehearsal-none"     # skip the demandlab import in default_snapshot()
    os.environ["DEMAND_LAB_HOME"] = "/nonexistent-p17-rehearsal"  # nothing of the live data tree is ever opened
    sys.path.insert(0, a.src)
    import vinoracle.sources as s
    if not os.path.realpath(s.__file__).startswith(os.path.realpath(a.src) + os.sep):
        raise SystemExit("vinoracle resolved to %s, not to the copy" % s.__file__)
    h = s.health()
    err = h.vin_central_error
    if err:
        err = err.strip().splitlines()[0][:300]
        err = re.sub(r"password=\S+", "password=***", err)
    print(json.dumps({"ok": bool(h.vin_central), "vehicles": h.vin_central_vehicles, "error": err, "user": user, "port": a.port}))
    return 0 if h.vin_central else 1


if __name__ == "__main__":
    sys.exit(main())
