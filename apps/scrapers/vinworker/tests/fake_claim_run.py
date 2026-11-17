"""The P2.5 fake-claim run: real `vinworker` processes (dry run) against a fake backend that speaks the worker-api
contract, to show that an AutoHelperBot job is never claimed by a worker without office-vpn.

    python -m vinworker.tests.fake_claim_run                  # starts its own fake backend on 127.0.0.1 (ephemeral port)
    python -m vinworker.tests.fake_claim_run --probe http://127.0.0.1:3101 --env-file ~/platform/env/stage-scrape.env
        # read-only: only `vinworker health` against a real stage Nest (reachability and credential); never claims

What it does (fake mode):
  1. a backend with four queued jobs, the AutoHelperBot ones OLDEST (a plain FIFO would hand them out first):
        #1 autohelperbot  #2 myauto  #3 autohelperbot  #4 copart
  2. six `vinworker start --once --dry-run` runs as worker host-1, which has NO office-vpn: it must take #2 and #4
     and never #1 or #3
  3. the same with a worker that DOES advertise office-vpn (office-1): it takes #1 and #3
  4. a worker that is handed an AutoHelperBot job anyway by a backend that does not filter (the old claim) refuses it
     and does not run or complete it
It exits 0 only when every assertion holds. The credential is a random value made for this run and is never printed.
"""
from __future__ import annotations

import argparse
import os
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path

from .fakegateway import FakeGateway

SCRAPERS = Path(__file__).resolve().parents[2]
FAILED = []


def check(ok: bool, text: str) -> None:
    print(("ok:   " if ok else "FAIL: ") + text)
    if not ok:
        FAILED.append(text)


def worker(url: str, token: str, worker_id: str, office_vpn: bool, extra_env: dict = None) -> subprocess.CompletedProcess:
    env = {"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(SCRAPERS), "ENV_FILE": "/nonexistent/vinworker.env",
           "HEARTBEAT_FILE": os.path.join(tempfile.gettempdir(), f"vinworker-fake-claim-{worker_id}"),
           "BACKEND_URL": url, "SERVICE_TOKEN": token, "WORKER_ID": worker_id,
           "OFFICE_VPN": "true" if office_vpn else "false", "HEARTBEAT_SECONDS": "1", "VIN_STAGE": "1", "VIN_PLATFORM_ROLE": "batch"}
    env.update(extra_env or {})
    p = subprocess.run([sys.executable, "-m", "vinworker", "start", "--once", "--dry-run"], cwd=str(SCRAPERS), env=env,
                       capture_output=True, text=True, timeout=120)
    assert token not in p.stdout + p.stderr, "the credential leaked into a worker's output"
    return p


def fake_mode() -> None:
    token = secrets.token_hex(16)
    gw = FakeGateway(tokens=(token,)).start()
    try:
        a1 = gw.add_job("autohelperbot", {"vin": "1N4AL3AP8EN388880"})
        m = gw.add_job("myauto", {"maxPages": 1})
        a2 = gw.add_job("autohelperbot", {"vin": "4W5XHPRL3RZ515275"})
        c = gw.add_job("copart")
        print(f"backend {gw.url}; jobs: #{a1} autohelperbot, #{m} myauto, #{a2} autohelperbot, #{c} copart (AutoHelperBot oldest)")

        print("\n-- worker host-1 (no office-vpn): six runs")
        for i in range(6):
            p = worker(gw.url, token, "host-1", office_vpn=False)
            line = next((ln for ln in p.stdout.splitlines() if "claimed job" in ln or "queue empty" in ln), "(no claim line)")
            print(f"   run {i + 1}: exit {p.returncode}  {line.strip()[:110]}")
            check(p.returncode == 0, f"host-1 run {i + 1} exited 0")
        host1 = [x for x in gw.claims if x["worker"] == "host-1"]
        check(len(host1) == 6, f"host-1 made 6 claims (made {len(host1)})")
        check(all("office-vpn" not in x["capabilities"] for x in host1), "no host-1 claim advertised office-vpn")
        check(all(x["job"] not in (a1, a2) for x in host1), "no host-1 claim returned an autohelperbot job")
        check({gw.jobs[m]["worker"], gw.jobs[c]["worker"]} == {"host-1"}, "host-1 ran the myauto and the copart job")
        check((gw.status(a1), gw.status(a2)) == ("pending", "pending") and gw.jobs[a1]["attempts"] == gw.jobs[a2]["attempts"] == 0,
              "both autohelperbot jobs are still pending with 0 attempts")

        print("\n-- worker office-1 (office-vpn): three runs")
        for i in range(3):
            p = worker(gw.url, token, "office-1", office_vpn=True)
            line = next((ln for ln in p.stdout.splitlines() if "claimed job" in ln or "queue empty" in ln), "(no claim line)")
            print(f"   run {i + 1}: exit {p.returncode}  {line.strip()[:110]}")
        check(gw.jobs[a1]["worker"] == "office-1" and gw.jobs[a2]["worker"] == "office-1", "office-1 took both autohelperbot jobs")
        check(gw.status(a1) == gw.status(a2) == "success", "and completed them (dry run: nothing was scraped)")
        office = [x for x in gw.claims if x["worker"] == "office-1"]
        check(all("office-vpn" in x["capabilities"] for x in office), "every office-1 claim advertised office-vpn")
    finally:
        gw.stop()

    print("\n-- a backend that does NOT filter (the old claim) hands an autohelperbot job to host-1")
    gw2 = FakeGateway(tokens=(token,), enforce_capabilities=False).start()
    try:
        a = gw2.add_job("autohelperbot", {"vin": "1GKS1FKT7NR214765"})
        p = worker(gw2.url, token, "host-1", office_vpn=False)
        refusal = [ln for ln in p.stdout.splitlines() if "refused" in ln]
        print("   " + (refusal[0].strip()[:150] if refusal else "(no refusal line)"))
        check(p.returncode == 0, "the worker exited cleanly")
        check(bool(refusal), "the worker logged that it refused the job")
        check(gw2.requests_to("/running") == [] and gw2.requests_to("/complete") == [], "it never started or completed the job")
        check(gw2.status(a) == "pending", "the job was handed back (pending again)")
    finally:
        gw2.stop()


def probe_mode(url: str, env_file: str) -> None:
    token = ""
    path = Path(os.path.expanduser(env_file))
    for line in path.read_text().splitlines():
        if line.startswith("SERVICE_TOKEN="):
            token = line.split("=", 1)[1].strip()
    check(bool(token), f"SERVICE_TOKEN present in {path.name} (value not shown)")
    env = {"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(SCRAPERS), "ENV_FILE": "/nonexistent/vinworker.env",
           "BACKEND_URL": url, "SERVICE_TOKEN": token, "WORKER_ID": "probe"}
    p = subprocess.run([sys.executable, "-m", "vinworker", "health"], cwd=str(SCRAPERS), env=env, capture_output=True,
                       text=True, timeout=60)
    assert token not in p.stdout + p.stderr
    print("   " + (p.stdout.strip() or p.stderr.strip()).replace("\n", "\n   "))
    print(f"   probe exit {p.returncode} (informational: P2.2 service tokens and P2.4 claim are integrated later)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe", help="read-only probe of a real stage Nest, for example http://127.0.0.1:3101")
    ap.add_argument("--env-file", default="~/platform/env/stage-scrape.env")
    opts = ap.parse_args()
    if opts.probe:
        probe_mode(opts.probe, opts.env_file)
        sys.exit(0)
    fake_mode()
    print("\nfake-claim run: " + ("FAILED (" + str(len(FAILED)) + ")" if FAILED else "all checks passed"))
    sys.exit(1 if FAILED else 0)
