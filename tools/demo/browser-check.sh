#!/usr/bin/env bash
# tools/demo/browser-check.sh - sign in to the running demo in a real (headless) browser with a THROW-AWAY user. HOST ONLY.
#   browser-check.sh [--url URL] [--role expert|admin]
# Uses playwright-core from a stage release's apps/frontend-next/node_modules (PW_MODULES, default the current stage release) and the host's
# chromium-1134 with ~/envs/chromelibs. The user is created in vin_central_demo with a random password (600 file) and deleted afterwards.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-browser
. "$HERE/lib.sh"
SCHEME=http; [ -n "$(net_get TLS_CERT_FILE)" ] && SCHEME=https
URL="$SCHEME://$(demo_bind):$(demo_port)"; ROLE=expert
while [ $# -gt 0 ]; do case "$1" in --url) URL=${2:-}; shift 2;; --role) ROLE=${2:-}; shift 2;; *) die "unknown argument $1";; esac; done
PWM=${PW_MODULES:-$(readlink -f "$PLATFORM/current-stage/platform")/apps/frontend-next/node_modules}
[ -d "$PWM/playwright-core" ] || die "no playwright-core in $PWM (set PW_MODULES)"
REL=$(readlink -f "$DEMO_CURRENT")
W=$(mktemp -d "$DEMO_RUN/browser.XXXXXX"); chmod 700 "$W"; SHOTS=$DEMO_LOGS/browser-$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$SHOTS"
EMAIL="browser-$(date +%s)@demo-smoke.invalid"
cleanup() { ( cd "$REL/api" && DATABASE_URL=$(envget "$ENV_API" DATABASE_URL) node test-user.js delete "$EMAIL" ) 2>&1 | sed 's/^/  /'; rm -rf "$W"; }
trap cleanup EXIT
( cd "$REL/api" && DATABASE_URL=$(envget "$ENV_API" DATABASE_URL) node test-user.js create "$EMAIL" "$ROLE" "$W/cred.env" ) | sed 's/^/  /'
echo "== browser check against $URL (role $ROLE)"
NODE_PATH=$PWM CHROME=$HOME/.cache/ms-playwright/chromium-1134/chrome-linux/chrome \
LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib" FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf" \
  node "$HERE/browser-check.js" "$URL" "$W/cred.env" "$SHOTS"
