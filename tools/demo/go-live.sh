#!/usr/bin/env bash
# tools/demo/go-live.sh - put the demo Nest on a network interface. RUNS ON THE HOST ONLY. Restarts ONLY demo-nest; nothing else moves.
#
#   go-live.sh [--bind IP] [--port N] [--trust-proxy LIST] [--cookie-secure] [--tls-cert FILE --tls-key FILE]
#              [--origin URL[,URL]] [--all-interfaces] [--allow-plain-http] [--dry-run]
#
#   --bind IP          the interface address Nest listens on (default 10.36.0.14). Must be an address of this host. 0.0.0.0 / :: only with --all-interfaces.
#   --port N           the demo port (default: the current one, 8080). Never a live, stage or reserved port.
#   --trust-proxy L    express "trust proxy": the proxy address(es) in front, e.g. 10.36.0.5 or 10.36.0.0/24,10.36.1.7 (or a hop count). Needed when the
#                      network team's proxy terminates TLS, so that the login throttle and the audit see the real client (X-Forwarded-For).
#   --cookie-secure    the session cookie gets Secure (set it when users reach the demo over HTTPS: the proxy's or ours)
#   --tls-cert/--tls-key  PEM files (readable by this user; copied to ~/platform/demo/tls, mode 600) - Nest then serves HTTPS itself.
#                      Implies --cookie-secure.
#   --origin URLS      extra allowed browser origins (e.g. https://demo.caucasusauto.com) for CORS; same-origin use needs none.
#   --dry-run          print the settings it would write and the checks, change nothing
#   --allow-plain-http (closed test networks only) allow a bind without TLS; otherwise go-live REFUSES unless the cookie is Secure
#                      (--tls-cert/--tls-key, or --cookie-secure with --trust-proxy for a TLS proxy in front).
# After the restart it proves the exposure: tools/probe-exposure.sh host, and then ONLY the demo port and sshd (22) may listen beyond loopback.
# If that check fails, the previous settings are put back and demo-nest is restarted on them (exit 1).
# Undo: tools/demo/go-dark.sh (back to 127.0.0.1).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-go-live
. "$HERE/lib.sh"
BIND=10.36.0.14; PORT_=""; TRUST=""; CSEC=false; CERT=""; KEY=""; ORIG=""; ALL=0; DRY=0; PLAIN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --bind) BIND=${2:-}; shift 2;;
    --port) PORT_=${2:-}; shift 2;;
    --trust-proxy) TRUST=${2:-}; shift 2;;
    --cookie-secure) CSEC=true; shift;;
    --tls-cert) CERT=${2:-}; shift 2;;
    --tls-key) KEY=${2:-}; shift 2;;
    --origin) ORIG=${2:-}; shift 2;;
    --all-interfaces) ALL=1; shift;;
    --dry-run) DRY=1; shift;;
    --allow-plain-http) PLAIN=1; shift;;
    *) die "unknown argument $1 (see the header of this script)";;
  esac
done
[ -n "$PORT_" ] || PORT_=$(demo_port)
[[ "$PORT_" =~ ^[0-9]{2,5}$ ]] && [ "$PORT_" -ge 1024 ] && [ "$PORT_" -le 65535 ] || die "--port must be 1024-65535"
is_live_port "$PORT_" && die "port $PORT_ is a LIVE port"
case " $STAGE_APP_PORTS $STAGE_BOOT_PORTS $SCRATCH_PG_PORT $DEMO_APP_PORTS " in *" $PORT_ "*) die "port $PORT_ is a stage/demo-internal port";; esac
case "$BIND" in
  0.0.0.0|::) [ "$ALL" = 1 ] || die "refusing to bind $BIND (every interface): pass --all-interfaces if that is really wanted";;
  127.*) die "--bind $BIND is loopback: use go-dark.sh";;
  *) ip -o addr show 2>/dev/null | awk '{split($4,a,"/"); print a[1]}' | grep -qx "$BIND" || die "--bind $BIND is not an address of this host ($(ip -o -4 addr show scope global | awk '{split($4,a,"/"); printf "%s ", a[1]}'))";;
esac
[ -n "$TRUST" ] && { [[ "$TRUST" =~ ^[0-9a-fA-F:.,/\ ]+$ ]] || [[ "$TRUST" =~ ^[0-9]+$ ]] || die "--trust-proxy must be addresses/subnets (comma separated) or a hop count"; }
[ -n "$ORIG" ] && { [[ "$ORIG" =~ ^https?://[A-Za-z0-9.:-]+(,https?://[A-Za-z0-9.:-]+)*$ ]] || die "--origin must be a comma separated list of http(s)://host[:port]"; }
if [ -n "$CERT$KEY" ]; then
  [ -n "$CERT" ] && [ -n "$KEY" ] || die "--tls-cert and --tls-key go together"
  [ -r "$CERT" ] && [ -r "$KEY" ] || die "cannot read the certificate or the key"
  openssl x509 -in "$CERT" -noout 2>/dev/null || die "$CERT is not a PEM certificate"
  openssl pkey -in "$KEY" -noout 2>/dev/null || die "$KEY is not a PEM private key"
  [ "$(openssl x509 -in "$CERT" -noout -pubkey 2>/dev/null | sha256sum)" = "$(openssl pkey -in "$KEY" -pubout 2>/dev/null | sha256sum)" ] || die "the key does not belong to the certificate"
  CSEC=true
fi
# Never publish the session cookie over cleartext HTTP by accident. A network bind needs either our own TLS
# (--tls-cert/--tls-key) or a TLS proxy in front (--cookie-secure --trust-proxy <proxy IPs> [--origin https://<domain>]).
# --allow-plain-http is the explicit, logged opt-out for a closed test network; the cookie can then be sniffed and replayed.
if [ "$CSEC" != true ]; then
  if [ "$PLAIN" = 1 ]; then
    echo "WARNING: --allow-plain-http: the session cookie travels in CLEARTEXT on the network (no Secure flag, no HSTS)." >&2
  else
    die "refusing a network bind over plain HTTP: the session cookie would be sent in cleartext. Use --tls-cert FILE --tls-key FILE, or (behind the network team's HTTPS proxy) --cookie-secure --trust-proxy <proxy IPs> --origin https://<domain>. A closed test network only: --allow-plain-http."
  fi
elif [ -z "$CERT" ] && [ -z "$TRUST" ]; then
  die "--cookie-secure without our own TLS means a TLS proxy is in front: pass --trust-proxy <proxy IPs> so the throttle, the audit and the /metrics refusal see the real client"
fi

NEW=$DEMO_NET.new.$$
{
  echo "# ~/platform/demo/net.env - written by tools/demo/go-live.sh $(date -u +%FT%TZ). No secret here."
  echo "DEMO_BIND=$BIND"
  echo "DEMO_PORT=$PORT_"
  echo "DEMO_ALL_INTERFACES=$ALL"
  echo "COOKIE_SECURE=$CSEC"
  [ -n "$TRUST" ] && echo "TRUST_PROXY=$TRUST"
  [ -n "$ORIG" ] && echo "EXTRA_ORIGINS=$ORIG"
  if [ -n "$CERT" ]; then echo "TLS_CERT_FILE=$DEMO/tls/cert.pem"; echo "TLS_KEY_FILE=$DEMO/tls/key.pem"; fi
} > "$NEW"
SCHEME=http; [ -n "$CERT" ] && SCHEME=https
echo "== demo network settings $( [ "$DRY" = 1 ] && echo '(DRY RUN: nothing changes)')"; grep -v '^#' "$NEW" | sed 's/^/  /'
echo "  -> demo-nest would listen on $SCHEME://$BIND:$PORT_ ; the Python app, workers, databases and every other port stay on 127.0.0.1"
if [ "$DRY" = 1 ]; then rm -f "$NEW"; echo "dry run: OK (no change made)$(sup_running || echo '; note: the demo is not running now')"; exit 0; fi
sup_running || { rm -f "$NEW"; die "the demo is not running (tools/demo/up.sh)"; }

if [ -n "$CERT" ]; then
  mkdir -p "$DEMO/tls"; chmod 700 "$DEMO/tls"
  ( umask 077; cp "$CERT" "$DEMO/tls/cert.pem.new" && cp "$KEY" "$DEMO/tls/key.pem.new" ) || die "cannot copy the TLS files"
  chmod 600 "$DEMO/tls/cert.pem.new" "$DEMO/tls/key.pem.new"; mv -f "$DEMO/tls/cert.pem.new" "$DEMO/tls/cert.pem"; mv -f "$DEMO/tls/key.pem.new" "$DEMO/tls/key.pem"
fi
OLD=$DEMO_RUN/net.env.before-golive
[ -f "$DEMO_NET" ] && cp -p "$DEMO_NET" "$OLD" || rm -f "$OLD"
chmod 600 "$NEW"; mv -f "$NEW" "$DEMO_NET"
log "go-live: net.env written ($BIND:$PORT_, cookie secure $CSEC, tls $( [ -n "$CERT" ] && echo on || echo off), trust proxy ${TRUST:-none})"

revert() {
  log "go-live: FAILED ($1); putting the previous settings back"
  if [ -f "$OLD" ]; then mv -f "$OLD" "$DEMO_NET"; else rm -f "$DEMO_NET"; fi
  supctl restart demo-nest > /dev/null 2>&1
  die "go-live failed: $1 (previous settings restored; demo-nest restarted on them)"
}
supctl restart demo-nest > /dev/null 2>&1 || revert "demo-nest did not restart (see $DEMO_LOGS/nest.log)"
ok=0
for i in $(seq 1 60); do
  if curl -fsS -k --max-time 3 "$SCHEME://$BIND:$PORT_/api/health/live" > /dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
[ "$ok" = 1 ] || revert "no answer on $SCHEME://$BIND:$PORT_/api/health/live within 60 s"
log "go-live: demo-nest answers on $SCHEME://$BIND:$PORT_"

# the exposure proof: only the demo port and sshd beyond loopback
OUT=$DEMO/exposure/golive-$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$DEMO/exposure"
bash "$PLATFORM/tools/probe-exposure.sh" host --label demo-golive --out "$OUT" > "$OUT.log" 2>&1 || true
[ -f "$OUT/listeners.tsv" ] || revert "probe-exposure produced no listener table ($OUT.log)"
bad=$(awk -F'\t' -v p="$PORT_" 'NR>1 && $3!="loopback" && $2!=22 && $2!=p {print $1":"$2" ("$4")"}' "$OUT/listeners.tsv")
badp=$(awk -F'\t' -v p="$PORT_" 'NR>1 && $3 ~ /^ANSWERS/ && $2!=p {print $1":"$2}' "$OUT/probes.tsv")
[ -z "$bad$badp" ] || revert "something besides the demo port and sshd is reachable beyond loopback: $bad $badp"
echo "== exposure (tools/probe-exposure.sh, saved in $OUT)"
awk -F'\t' 'NR>1 && $3!="loopback" {print "  open beyond loopback: " $1 ":" $2 "  " $3 "  " $4}' "$OUT/listeners.tsv"
echo "OK: only the demo port $PORT_ and sshd (22) listen beyond loopback. The demo is at $SCHEME://$BIND:$PORT_/"
log "go-live: done; exposure proof $OUT"
