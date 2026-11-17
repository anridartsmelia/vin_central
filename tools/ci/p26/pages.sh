#!/usr/bin/env bash
# tools/ci/p26/pages.sh - the headless-chromium check of the rewritten legacy ops pages against the running stage app. HOST ONLY.
# node 22 from ~/envs/apps, playwright-core 1.47.0 (installed under ~/platform/scratch/p26/pw), the chromium-1134 in ~/.cache/ms-playwright,
# its libraries from ~/envs/chromelibs (no sudo on the host). The stage assertion key is read from the mode-600 stage-api.env and reaches node
# through its environment only; screenshots go to ~/platform/logs/p26/shots (the laptop copies them with scp for a human look).
SCRIPT=p26-pages
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P26_LABEL:-p26}
TEST=$P/releases/$LABEL/platform/apps/models/tests/server/ops_pages.mjs
PW=$P/scratch/p26/pw
OUT=${P26_SHOTS:-$LOGS/p26/shots}
[ -f "$TEST" ] || die "no $TEST (sync the release first)"
[ -d "$PW/node_modules/playwright-core" ] || die "playwright-core is not installed under $PW (cd $PW && npm install playwright-core@1.47.0)"
mkdir -p "$OUT"
key=$(envget "$ENVDIR/stage-api.env" ASSERTION_PRIVATE_KEY) || exit 2
kid=$(envget "$ENVDIR/stage-api.env" ASSERTION_KID) || exit 2
(
  for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
  export PATH="$HOME/envs/apps/bin:/usr/bin:/bin" LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib" FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf" PW="$PW" OUT="$OUT" LANG=C LC_ALL=C
  export ASSERTION_PRIVATE_KEY="$key" ASSERTION_KID="$kid"
  exec nice -n 10 taskset -c 8-39 node "$TEST"
)
