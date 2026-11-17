#!/usr/bin/env bash
# tools/ci/P0.8.sh - P0.8 watchdog allow-list verification (HOST ONLY; ci-host.sh P0.8). Runs the three suites from tools/watchdog:
# dry-run (verdicts under simulated heat, memory, load), real loop (a patched copy signalling only throwaway processes) and the
# installer/rollback in a sandbox HOME. All are read-only against the live watchdog. The last line says whether the LIVE install has
# been applied; that is the user's step (tools/watchdog/install-p08.sh) and does not change this script's exit code.
W=$HOME/platform/tools/watchdog
rc=0
for t in test-dryrun test-loop test-install; do
  echo "=========== $t"
  bash "$W/$t.sh" 2>&1 | tail -n 60
  r=${PIPESTATUS[0]}; echo "== $t exit $r"; [ "$r" = 0 ] || rc=1
done
echo "=========== live install state (informational)"
live=$(sha256sum < "$HOME/watchdog.sh" | cut -c1-16); new=$(sha256sum < "$HOME/platform/tools/server-watchdog.sh" 2>/dev/null | cut -c1-16)
pid=$(cat "$HOME/logs/watchdog.pid" 2>/dev/null)
if [ "$live" = "$new" ]; then echo "LIVE INSTALL: APPLIED (~/watchdog.sh is the allow-list script; running watchdog pid $pid)"
else echo "LIVE INSTALL: NOT APPLIED (~/watchdog.sh sha $live is the original; running watchdog pid $pid has no allow-list; apply with tools/watchdog/install-p08.sh after the user agrees)"; fi
exit $rc
