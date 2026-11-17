#!/usr/bin/env bash
# tools/demo/scrapers.sh on|off|status - switch the scrape buttons of the DEMO on or off. RUNS ON THE HOST ONLY.
#
#   on      features.env SCRAPERS=on, restart the demo Nest: the scrape, import, discovery and worker-queue buttons queue jobs,
#           as on stage (DEMO_PAID_OFF=false)
#   off     SCRAPERS=off (the default), restart the demo Nest: those buttons answer 503 provider_not_configured again
#   status  the setting, and what the running demo Nest uses
#
# A queued scrape job is taken only by a running scrape worker: ahb-worker.sh (AutoHelperBot). Copart, IAAI and myauto are blocked
# from this host (hCaptcha, Cloudflare; never bypassed), so their jobs fail here, as on stage. The paid sources stay switched by their keys.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-scrapers
. "$HERE/lib.sh"

nest_paid_off() {
  local pid
  pid=$(supctl pid demo-nest 2>/dev/null)
  case "$pid" in ''|0|*[!0-9]*) echo "(demo-nest not running)"; return;; esac
  tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | sed -n 's/^DEMO_PAID_OFF=//p'
}

set_scrapers() {
  local tmp
  mkdir -p "$DEMO"
  tmp=$(mktemp "$DEMO/.features.XXXXXX")
  [ -f "$DEMO_FEATURES" ] && grep -v '^SCRAPERS=' "$DEMO_FEATURES" > "$tmp"
  echo "SCRAPERS=$1" >> "$tmp"
  chmod 644 "$tmp" && mv "$tmp" "$DEMO_FEATURES" || die "cannot write $DEMO_FEATURES"
  log "scrapers: SCRAPERS=$1 in $DEMO_FEATURES; restarting demo-nest"
  "$HERE/supervisor.sh" restart demo-nest || die "demo-nest did not restart"
  echo "scrapers $1; the demo Nest now runs with DEMO_PAID_OFF=$(nest_paid_off)"
}

case "${1:-}" in
  on|off) set_scrapers "$1" ;;
  status) echo "setting SCRAPERS=$(feat_get SCRAPERS off); running demo Nest DEMO_PAID_OFF=$(nest_paid_off)" ;;
  *) echo "usage: $0 on|off|status"; exit 2 ;;
esac
