#!/usr/bin/env python3
"""Compare `pip freeze` of the new venv with the live venv's and with requirements.lock (verification).

    compare_freeze.py --lock requirements.lock --new FREEZE --live FREEZE

Passes (exit 0) only when
  * the new venv's freeze equals the lock's pins exactly (no extra or missing package, same versions), and
  * the new freeze differs from the live freeze by exactly the changes the lock header records:
    the removal of the editable demandlab line (REMOVED), the additions (ADDED), nothing else.
Standard library only.
"""
from __future__ import annotations

import argparse
import re
import sys


def norm(n: str) -> str:
    return re.sub(r"[-_.]+", "-", n).lower()


def pins_of(path: str) -> tuple[dict, list[str]]:
    d, editable = {}, []
    for line in open(path):
        s = line.strip()
        if s.startswith("-e "):
            editable.append(s)
        m = re.match(r"([A-Za-z0-9._-]+)==(\S+?)(?:\s*\\)?$", s)
        if m and not s.startswith("#"):
            d[norm(m.group(1))] = m.group(2)
    return d, editable


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lock", required=True)
    ap.add_argument("--new", required=True)
    ap.add_argument("--live", required=True)
    a = ap.parse_args()
    lock, _ = pins_of(a.lock)
    new, new_editable = pins_of(a.new)
    live, live_editable = pins_of(a.live)
    header = [l for l in open(a.lock) if l.startswith("# ADDED:") or l.startswith("# REMOVED:")]
    rec_added = {norm(re.match(r"# ADDED: ([A-Za-z0-9._-]+)==", l).group(1)): re.match(r"# ADDED: [A-Za-z0-9._-]+==(\S+)", l).group(1)
                 for l in header if l.startswith("# ADDED:")}
    rec_removed = [l.split(":", 1)[1].split("   (")[0].strip() for l in header if l.startswith("# REMOVED:")]
    bad = 0

    def say(ok: bool, msg: str) -> None:
        nonlocal bad
        print(("ok    " if ok else "FAIL  ") + msg)
        bad += (not ok)

    say(new == lock, f"venv freeze == lock pins ({len(new)} packages vs {len(lock)})")
    if new != lock:
        for k in sorted(set(new) | set(lock)):
            if new.get(k) != lock.get(k):
                print(f"        {k}: venv {new.get(k)} lock {lock.get(k)}")
    say(not new_editable, "no editable (-e) line in the new venv's freeze")
    say(sorted(live_editable) == sorted(rec_removed), f"the editable lines removed from live are exactly the recorded ones ({live_editable})")
    added = {k: v for k, v in new.items() if k not in live}
    changed = {k: (live[k], new[k]) for k in live if k in new and live[k] != new[k]}
    gone = [k for k in live if k not in new]
    say(added == rec_added, f"packages added to live = the recorded additions {sorted(rec_added)}")
    if added != rec_added:
        print(f"        found {sorted(added.items())}")
    say(not changed, f"no package version differs from live ({len(live) - len(changed)} of {len(live)} identical)")
    if changed:
        print(f"        {changed}")
    say(not gone, "no package of live is missing")
    if gone:
        print(f"        {gone}")
    print(f"{'compare_freeze: all identical apart from the recorded changes' if not bad else f'compare_freeze: {bad} difference(s)'}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
