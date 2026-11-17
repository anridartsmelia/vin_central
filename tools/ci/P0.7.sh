#!/usr/bin/env bash
# tools/ci/P0.7.sh - baseline integrity (HOST ONLY, read only, no request to a live service): the golden Camry check stored with the
# baseline, the data-tree diff, and baseline vs the recheck captures with the CURRENT compare rules. A fresh capture is a separate,
# off-hours step (tools/baseline/capture.sh); this script never calls a live route.
P=$HOME/platform; B=$P/baseline; PY=$HOME/vin-demand-lab/backend/.venv/bin/python; rc=0
ok() { echo "ok:   $*"; }; bad() { echo "FAIL: $*"; rc=1; }
"$PY" -c "import json,sys; j=json.load(open('$B/golden_camry.json')); sys.exit(0 if j.get('all_ok') else 1)" && ok "golden Camry stored with the baseline: all checks ok" || bad "golden_camry.json not all_ok"
[ "$(grep -c UNEXPECTED "$B/data-tree-diff.txt")" = 0 ] && ok "data-tree-diff: no unexpected write" || bad "data-tree-diff lists an unexpected write"
for d in "$B/recheck-1" "$P/baseline-gate1"; do
  [ -d "$d" ] || continue
  out=$(nice -n 10 "$PY" "$P/tools/baseline/compare.py" compare "$B" "$d" 2>&1); r=$?
  echo "$out" | grep -E '^(== |RESULT)' | sed "s|^|   [$(basename $d)] |"
  [ "$r" = 0 ] && ok "compare baseline vs $(basename "$d"): UNCHANGED" || bad "compare baseline vs $(basename "$d") exit $r"
done
echo "RESULT: P0.7 $([ $rc = 0 ] && echo PASS || echo FAIL)"; exit $rc
