#!/usr/bin/env bash
# tools/ci/p28/sync.sh - LAPTOP helper: put the code the P2.8 verification needs on the host through tools/sync-stage.sh (the only way code reaches the host).
#
#   tools/ci/p28/sync.sh [--label p28] [--with-vin]
#
# Why not a plain `sync-stage.sh --label p28`: other work packages edit apps/models at the same time (P2.7 adds platform_models/compat and platform_models/server/vin while
# it is unfinished). A verification of THIS package must not run on someone else's half-written code, so the tree that is synced is a copy in the scratchpad that holds
# apps/models without those paths (unless --with-vin), the contracts (schemas the tests validate against) and the baseline tools. Nothing here runs Python or Node; it is
# rsync into a scratch directory and then sync-stage.sh. --with-vin syncs everything of apps/models (the integration run once P2.7 is final).
set -u
REPO=$(cd "$(dirname "$0")/../../.." && pwd)
LABEL=p28
WITHVIN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --label) LABEL=${2:?}; shift 2;;
    --with-vin) WITHVIN=1; shift;;
    *) echo "sync.sh: unknown argument $1" >&2; exit 2;;
  esac
done
SCR=${P28_SCRATCH:-/private/tmp/claude-501/-Users-home-Desktop-VIN-Intelligence-Platform-Docs/b1799539-a51c-4f2f-a6bf-e894b780cdf6/scratchpad}/p28-src
mkdir -p "$SCR"
EX=(--exclude=__pycache__ --exclude='*.pyc' --exclude=.DS_Store)
if [ "$WITHVIN" = 0 ]; then
  EX+=(--exclude=/apps/models/platform_models/compat --exclude=/apps/models/platform_models/server/vin --exclude=/apps/models/tests/vin)
fi
cd "$REPO" || exit 1
rsync -a --delete --delete-excluded "${EX[@]}" -R apps/models docs/contracts tools/baseline deploy/services.yaml "$SCR/" || exit 1
echo "p28 source tree: $SCR ($(find "$SCR" -type f | wc -l | tr -d ' ') files; P2.7 paths $( [ "$WITHVIN" = 1 ] && echo included || echo excluded))"
exec "$REPO/tools/sync-stage.sh" --label "$LABEL" --what platform --src "$SCR"
