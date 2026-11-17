#!/usr/bin/env bash
# tools/demo/demo-e2e.sh - open every screen of the running demo as expert, admin and superadmin in headless chromium. HOST ONLY.
#   demo-e2e.sh [--url URL] [--roles expert,admin,superadmin]     env: VW/VH viewport (default 1280x860), KA=1 Georgian
# Throw-away users (@demo-smoke.invalid, random passwords in a 600 temp dir) are created in vin_central_demo and deleted afterwards.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-e2e
. "$HERE/lib.sh"
SCHEME=http; [ -n "$(net_get TLS_CERT_FILE)" ] && SCHEME=https
URL="$SCHEME://$(demo_bind):$(demo_port)"; ROLES=expert,admin,superadmin
while [ $# -gt 0 ]; do case "$1" in --url) URL=${2:-}; shift 2;; --roles) ROLES=${2:-}; shift 2;; *) die "unknown argument $1";; esac; done
PWM=${PW_MODULES:-$(readlink -f "$PLATFORM/current-stage/platform")/apps/frontend-next/node_modules}
[ -d "$PWM/playwright-core" ] || PWM=$PLATFORM/releases/sp-branding/platform/apps/frontend-next/node_modules
[ -d "$PWM/playwright-core" ] || die "no playwright-core in $PWM (set PW_MODULES)"
REL=$(readlink -f "$DEMO_CURRENT")
W=$(mktemp -d "$DEMO_RUN/e2e.XXXXXX"); chmod 700 "$W"; SHOTS=$DEMO_LOGS/e2e-$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$SHOTS"
STAMP=$(date +%s); EMAILS=""
cleanup() {
  for e in $EMAILS; do ( cd "$REL/api" && DATABASE_URL=$(envget "$ENV_API" DATABASE_URL) node test-user.js delete "$e" ) 2>&1 | sed 's/^/  /'; done
  rm -rf "$W"
}
trap cleanup EXIT
for r in ${ROLES//,/ }; do
  e="e2e-$r-$STAMP@demo-smoke.invalid"; EMAILS="$EMAILS $e"
  ( cd "$REL/api" && DATABASE_URL=$(envget "$ENV_API" DATABASE_URL) node test-user.js create "$e" "$r" "$W/$r.env" ) | sed 's/^/  /'
done
echo "== demo e2e against $URL (roles $ROLES)"
NODE_PATH=$PWM CHROME=$HOME/.cache/ms-playwright/chromium-1134/chrome-linux/chrome \
LD_LIBRARY_PATH="$HOME/envs/chromelibs/lib" FONTCONFIG_FILE="$HOME/envs/chromelibs/etc/fonts/fonts.conf" \
  node "$HERE/demo-e2e.js" "$URL" "$W" "$SHOTS" "$ROLES"
