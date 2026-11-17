#!/usr/bin/env python3
"""Write apps/models/requirements.lock: exact pins plus every sha256 PyPI publishes for each pinned release.

Runs on the HOST (needs egress to pypi.org). Standard library only.

    make_lock.py --live-freeze FILE --venv-freeze FILE --out requirements.lock

  --live-freeze   `pip freeze` of the live venv (the editable demandlab line is dropped and recorded)
  --venv-freeze   `pip freeze` of the first-pass venv that has the live pins plus the deliberate additions
The two freezes are diffed: the lock may differ from live ONLY by the additions (anything else aborts). Every difference is written
into the lock header as "# REMOVED:" and "# ADDED:" lines, which tests/legacy_runner/env/compare_freeze.py reads back.
Install from the lock (hash-checked, no resolver):  pip install --require-hashes --no-deps -r requirements.lock
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.request

INTENDED_ADDITIONS = {"pyjwt", "cryptography"}   # the only two packages added on purpose (platform identity: ES256 assertions)


def norm(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def read_freeze(path: str) -> tuple[dict, list[str]]:
    pins, other = {}, []
    for line in open(path):
        line = line.strip()
        if not line:
            continue
        if line.startswith("#") or line.startswith("-e "):
            other.append(line)
            continue
        m = re.fullmatch(r"([A-Za-z0-9._-]+)==(\S+)", line)
        if not m:
            raise SystemExit(f"make_lock: cannot parse freeze line: {line!r}")
        pins[norm(m.group(1))] = (m.group(1), m.group(2))
    return pins, other


def hashes(name: str, version: str) -> list[str]:
    url = f"https://pypi.org/pypi/{norm(name)}/{version}/json"
    last = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                data = json.load(r)
            hs = sorted({f["digests"]["sha256"] for f in data["urls"]})
            if not hs:
                raise RuntimeError("no files")
            return hs
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(2 * (attempt + 1))
    raise SystemExit(f"make_lock: cannot read hashes of {name}=={version}: {last}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--live-freeze", required=True)
    ap.add_argument("--venv-freeze", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--live-sha", default="")
    a = ap.parse_args()
    live, live_other = read_freeze(a.live_freeze)
    new, _ = read_freeze(a.venv_freeze)
    removed = [l for l in live_other if l.startswith("-e ")]
    changed = [k for k in live if k in new and live[k][1] != new[k][1]]
    gone = [k for k in live if k not in new]
    added = sorted(k for k in new if k not in live)
    if changed or gone:
        raise SystemExit(f"make_lock: the venv differs from live beyond additions: changed={changed} removed={gone}")
    if not INTENDED_ADDITIONS <= set(added):
        raise SystemExit(f"make_lock: intended additions missing: {INTENDED_ADDITIONS - set(added)}")
    transitive = [k for k in added if k not in INTENDED_ADDITIONS]

    lines = [
        "# apps/models/requirements.lock - the Python environment of the platform's model services (P1.4).",
        "#",
        "# Source: `pip freeze` of the live venv ~/vin-demand-lab/backend/.venv on the GPU host" + (f" (sha256 {a.live_sha})" if a.live_sha else "") + ",",
        "# Python 3.14.4, torch 2.14.1 (PyPI CUDA 13 wheels), scikit-learn 1.9.1. Every version below is the live version.",
        "# Install (hash-checked, no resolver):",
        "#     /usr/bin/python3.14 -m venv ~/platform/venv-models",
        "#     ~/platform/venv-models/bin/python -m pip install pip==26.2.1",
        "#     ~/platform/venv-models/bin/python -m pip install --require-hashes --no-deps -r requirements.lock",
        "# tools/ci/models.sh build-env does exactly this; tools/ci/models.sh verify compares the result with the live freeze.",
        "#",
        "# The ONLY differences from the live freeze (recorded here, read back by tests/legacy_runner/env/compare_freeze.py):",
    ]
    for r in removed:
        lines.append(f"# REMOVED: {r}   (demandlab is NOT installed: it is imported from the staged lab copy by PYTHONPATH, see platform_models/startup_assert.py)")
    for k in sorted(INTENDED_ADDITIONS):
        lines.append(f"# ADDED: {new[k][0]}=={new[k][1]}   (on purpose: platform identity assertions, ES256)")
    for k in transitive:
        lines.append(f"# ADDED: {new[k][0]}=={new[k][1]}   (transitive dependency of cryptography)")
    lines.append("#")
    out = list(lines)
    for k in sorted(new, key=lambda x: x):
        name, ver = new[k]
        hs = hashes(name, ver)
        out.append(f"{name}=={ver} \\")
        out.extend(f"    --hash=sha256:{h}" + (" \\" if i < len(hs) - 1 else "") for i, h in enumerate(hs))
        print(f"{name}=={ver}: {len(hs)} hashes", file=sys.stderr)
    open(a.out, "w").write("\n".join(out) + "\n")
    print(f"wrote {a.out}: {len(new)} pins ({len(removed)} removed, {len(added)} added)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
