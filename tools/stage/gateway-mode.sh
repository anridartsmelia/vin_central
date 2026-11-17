#!/usr/bin/env bash
# tools/stage/gateway-mode.sh - choose what the STAGE gateway talks to. RUNS ON THE HOST ONLY.
#
#   gateway-mode.sh models                 every /m/* family goes to the merged Python app (MODELS_URL, :8199 on stage)   [the stage default]
#   gateway-mode.sh legacy-stub PORT       the OLD-upstream mode, but with the three legacy upstreams pointed at a stub on 127.0.0.1:PORT
#                                          (tests of the legacy translator without touching the live demo)
#   gateway-mode.sh legacy                 the shipped day-1 table: /m/vin/* -> :8110, /m/ops/* -> :8600, the rest -> :8099, all LIVE services.
#                                          REFUSED unless ALLOW_LIVE_LEGACY_READS=1: during Phase 2 no stage process may call the live Oracle.
#   gateway-mode.sh show                   print the table in force (rules and upstream addresses only)
#   options: --base FILE   the table to start from (default: the current stage release's apps/backend/src/gateway/gateway.routes.json)
#            --out FILE    where to write (default ~/platform/run/gateway.routes.json, the file tools/stage/api.sh points GATEWAY_ROUTES_FILE at)
#
# The gateway re-reads its route table within a second (GatewayConfigService): changing the mode needs NO restart. The file is written to a
# temporary name and renamed, so the gateway never reads a half-written table. A table that does not validate is not applied by the gateway;
# it keeps the previous one and says so in /api/health/platform (gateway.table.error).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=gateway-mode
. "$HERE/lib.sh"

MODE=${1:-show}; shift || true
PORT=""
case "$MODE" in legacy-stub) PORT=${1:-}; shift || true;; esac
BASE=${STAGE_RELEASE:-$PLATFORM/current-stage/platform}/apps/backend/src/gateway/gateway.routes.json
OUT=$RUN/gateway.routes.json
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE=${2:-}; shift 2;;
    --out) OUT=${2:-}; shift 2;;
    *) die "unknown argument $1";;
  esac
done
command -v node >/dev/null 2>&1 || die "node not found (expected in ~/envs/apps/bin)"

if [ "$MODE" = show ]; then
  [ -f "$OUT" ] || { echo "no table at $OUT (the gateway would use the copy next to its compiled module: every family -> the merged Python app)"; exit 1; }
  node -e '
    const t = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const r of t.rules) console.log("rule   " + r.match.padEnd(10) + " -> " + r.to + "  (" + t.upstreams[r.to].kind + " " + t.upstreams[r.to].url + (t.upstreams[r.to].url_env ? ", url_env " + t.upstreams[r.to].url_env : "") + ")");' "$OUT"
  exit 0
fi

case "$MODE" in
  models) :;;
  legacy-stub) [[ "$PORT" =~ ^[0-9]{4,5}$ ]] || die "legacy-stub needs a port"; is_live_port "$PORT" && die "port $PORT is a live port";;
  legacy) [ "${ALLOW_LIVE_LEGACY_READS:-0}" = 1 ] || die "REFUSED: the legacy table points at the LIVE services (:8099, :8110, :8600). In Phase 2 no stage process may call the live Oracle; set ALLOW_LIVE_LEGACY_READS=1 only when the user has said so, or use legacy-stub PORT";;
  *) die "usage: gateway-mode.sh models | legacy-stub PORT | legacy | show [--base FILE] [--out FILE]";;
esac
[ -f "$BASE" ] || die "no base table at $BASE (tools/stage/stack.sh build, or --base FILE)"
mkdir -p "$(dirname "$OUT")"
TMP=$OUT.tmp.$$
node -e '
  const fs = require("fs");
  const [mode, base, out, port] = process.argv.slice(1);
  const t = JSON.parse(fs.readFileSync(base, "utf8"));
  // the day-1 rules, written out here: since the security sprint the SHIPPED table routes everything to the merged Python app (it never defaults to the
  // live services), so the legacy modes build their rules themselves instead of taking them from the base table
  const day1 = [{ match: "/m/vin/*", to: "oracle-legacy" }, { match: "/m/ops/*", to: "monitor-legacy" }, { match: "/m/*", to: "lab-legacy" }];
  if (mode === "models") {
    t.rules = t.rules.map((r) => ({ ...r, to: "models" }));
  } else if (mode === "legacy-stub") {
    for (const u of Object.values(t.upstreams)) if (u.kind === "legacy") u.url = "http://127.0.0.1:" + port;
    t.rules = day1;
  } else if (mode === "legacy") {
    t.rules = day1;
  }
  fs.writeFileSync(out, JSON.stringify(t, null, 2) + "\n", { mode: 0o644 });' "$MODE" "$BASE" "$TMP" "$PORT" || { rm -f "$TMP"; die "could not write the table"; }
mv -f "$TMP" "$OUT"
log "gateway table set to '$MODE' ($OUT)"
node -e '
  const t = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  console.log(t.rules.map((r) => r.match + "->" + r.to).join("  "));' "$OUT"
