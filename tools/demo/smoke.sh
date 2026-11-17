#!/usr/bin/env bash
# tools/demo/smoke.sh - prove the running demo works end to end, with a THROW-AWAY login. HOST ONLY.
#   smoke.sh [--url http://127.0.0.1:8080] [--keep-user]
# 1 web app (GET /, an asset)  2 health  3 a throw-away expert user is created in vin_central_demo (random password in a 600 file,
# never printed)  4 login -> the vc_session_demo cookie; /api/auth/me  5 the gateway to the Python app with the ES256 identity:
# /api/m/lab/meta, /api/m/models (and /api/m/ops/snapshots refused for an expert)  6 a login with a wrong password is refused  7 logout  8 the user is deleted.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-smoke
. "$HERE/lib.sh"
SCHEME=http; [ -n "$(net_get TLS_CERT_FILE)" ] && SCHEME=https
URL="$SCHEME://$(demo_bind):$(demo_port)"; KEEP=0
while [ $# -gt 0 ]; do case "$1" in --url) URL=${2:-}; shift 2;; --keep-user) KEEP=1; shift;; *) die "unknown argument $1";; esac; done
REL=$(readlink -f "$DEMO_CURRENT")
W=$(mktemp -d "$DEMO_RUN/smoke.XXXXXX"); chmod 700 "$W"
EMAIL="smoke-$(date +%s)@demo-smoke.invalid"
pass=0; fail=0
ok() { echo "  ok    $*"; pass=$((pass+1)); }
bad() { echo "  FAIL  $*"; fail=$((fail+1)); }
cleanup() {
  if [ "$KEEP" = 0 ]; then
    ( cd "$REL/api" && DATABASE_URL=$(envget "$ENV_API" DATABASE_URL) node test-user.js delete "$EMAIL" ) 2>&1 | sed 's/^/  /'
  fi
  rm -rf "$W"
}
trap cleanup EXIT
C=(curl -s -k --max-time 30)
code() { "${C[@]}" -o "$W/body" -w '%{http_code}' "$@"; }

echo "== demo smoke test against $URL"
[ "$(code "$URL/")" = 200 ] && grep -qi '<div id="root"\|<html' "$W/body" && ok "GET / serves the web app" || bad "GET / ($(head -c 200 "$W/body"))"
asset=$(grep -o '/assets/[^"]*\.js' "$W/body" | head -1)
[ -n "$asset" ] && [ "$(code "$URL$asset")" = 200 ] && ok "GET $asset" || bad "a web asset ($asset)"
[ "$(code "$URL/api/health/live")" = 200 ] && ok "GET /api/health/live" || bad "/api/health/live"
c=$(code "$URL/api/health/ready"); [ "$c" = 200 ] && ok "GET /api/health/ready" || bad "/api/health/ready $c $(head -c 300 "$W/body")"
[ "$(code "$URL/api/auth/me")" = 401 ] && ok "GET /api/auth/me without a session -> 401" || bad "/api/auth/me without a session is not 401"

( cd "$REL/api" && DATABASE_URL=$(envget "$ENV_API" DATABASE_URL) node test-user.js create "$EMAIL" expert "$W/cred.env" ) | sed 's/^/  /'
[ -f "$W/cred.env" ] || { bad "could not create the throw-away user"; exit 1; }
# the login body is built from the 600 file by jq (the password never reaches a command line)
jq -n --rawfile f "$W/cred.env" '($f | split("\n") | map(select(length>0) | split("=") | {(.[0]): (.[1:] | join("="))}) | add) as $c | {email: $c.EMAIL, password: $c.PASSWORD}' > "$W/login.json"
chmod 600 "$W/login.json"
c=$("${C[@]}" -c "$W/jar" -o "$W/body" -w '%{http_code}' -H 'Content-Type: application/json' --data-binary @"$W/login.json" "$URL/api/auth/login")
case "$c" in 200|201) ok "POST /api/auth/login -> $c";; *) bad "login -> $c $(head -c 300 "$W/body")";; esac
grep -q 'vc_session_demo' "$W/jar" && ok "session cookie vc_session_demo set" || bad "no vc_session_demo cookie"
c=$("${C[@]}" -b "$W/jar" -o "$W/body" -w '%{http_code}' "$URL/api/auth/me")
[ "$c" = 200 ] && grep -q "$EMAIL" "$W/body" && ok "GET /api/auth/me with the cookie -> the throw-away user" || bad "/api/auth/me -> $c"
for p in /api/m/lab/meta /api/m/models; do
  c=$("${C[@]}" -b "$W/jar" -o "$W/body" -w '%{http_code}' "$URL$p")
  [ "$c" = 200 ] && ok "GET $p (gateway -> Python app :$DEMO_PY_PORT) -> 200, $(wc -c < "$W/body") bytes" || bad "GET $p -> $c $(head -c 200 "$W/body")"
done
# a VIN of the demo database through the VIN profile and the price lookup (estimate worker); slow the first time
VIN=$("$STAGE_TOOLS_DIR/pg-stage.sh" psql -At -d "$DEMO_DB" -c "select vin from vehicles where vin ~ '^[A-HJ-NPR-Z0-9]{17}\$' order by random() limit 1" 2>/dev/null)
if [ -n "$VIN" ]; then
  for p in "" /prices; do
    t=$(date +%s)
    c=$(curl -s -k --max-time 180 -b "$W/jar" -o "$W/body" -w '%{http_code}' "$URL/api/m/vin/$VIN$p")
    [ "$c" = 200 ] && ok "GET /api/m/vin/<a demo VIN>$p -> 200 in $(( $(date +%s) - t )) s, $(wc -c < "$W/body") bytes" || bad "GET /api/m/vin/<vin>$p -> $c $(head -c 200 "$W/body")"
  done
else
  bad "no VIN found in $DEMO_DB.vehicles"
fi
c=$("${C[@]}" -b "$W/jar" -o "$W/body" -w '%{http_code}' "$URL/api/m/ops/snapshots")
[ "$c" = 403 ] && ok "GET /api/m/ops/snapshots as an expert -> 403 (admin-only ops pages are role-gated)" || bad "ops as expert -> $c"
jq '.password = "wrong-password-for-the-smoke-test"' "$W/login.json" > "$W/wrong.json"
c=$("${C[@]}" -o "$W/body" -w '%{http_code}' -H 'Content-Type: application/json' --data-binary @"$W/wrong.json" "$URL/api/auth/login")
[ "$c" = 401 ] && ok "a wrong password is refused (401)" || bad "wrong password -> $c"
c=$("${C[@]}" -b "$W/jar" -o /dev/null -w '%{http_code}' -X POST -H 'X-VC-Csrf: 1' "$URL/api/auth/logout")
case "$c" in 200|201|204) ok "POST /api/auth/logout -> $c";; *) bad "logout -> $c";; esac
echo "== smoke: $pass passed, $fail failed"
[ "$fail" = 0 ]
