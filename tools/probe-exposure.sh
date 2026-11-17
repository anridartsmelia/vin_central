#!/bin/bash
# tools/probe-exposure.sh measure what the GPU host exposes, before and after the loopback change.
#
#   host mode (run ON the host, e.g. ssh $VIN_HOST 'bash ~/platform/tools/probe-exposure.sh host --label before'):
#       ss -ltn for every listener (loopback / wildcard / one interface), then a curl from the host to each probe port
#       on each of the host's own non-loopback addresses, including the second interface 16.1.15.2/30 that the audit
#       did not probe. A listener bound to 127.0.0.1 refuses on those addresses; a wildcard listener answers.
#   laptop mode (run on the laptop over the VPN):
#       tools/probe-exposure.sh laptop --label before        nc and curl to HOST:3001 8600 5190 3101 8199 (+ the other ports)
#
# Results are saved (default: ~/platform/exposure/<label>-<UTC stamp>/ on the host, ./exposure-<label>-<UTC stamp>/ on
# the laptop): listeners.tsv, probes.tsv, summary.txt. The command exits 1 when a listener is open to other machines
# (the exposure gate: nothing on 0.0.0.0 or :: except sshd), 0 when only loopback remains, 2 on a usage error.
# It only connects and issues one GET /; it never sends credentials or changes anything.
set -u
mode=${1:-}; shift || true
label=before; out=""; target=10.36.0.14
while [ $# -gt 0 ]; do
  case $1 in
    --label) label=${2:?}; shift 2 ;;
    --out) out=${2:?}; shift 2 ;;
    --host) target=${2:?}; shift 2 ;;
    *) echo "probe-exposure.sh: unknown argument '$1'" >&2; exit 2 ;;
  esac
done
# The ports the exposure question is about, then every other port the platform uses.
CORE_PORTS="3001 8600 5190 3101 8199"
OTHER_PORTS="5173 5180 8099 8110 5432 3102 3201 8299 5433 5434"
stamp=$(date -u +%Y%m%dT%H%M%SZ)

case $mode in
host)
  [ "$(uname -s)" = Linux ] || { echo "probe-exposure.sh host: run this on the GPU host, not here" >&2; exit 2; }
  command -v ss >/dev/null || { echo "ss not found" >&2; exit 2; }
  out=${out:-$HOME/platform/exposure/$label-$stamp}
  mkdir -p "$out"; chmod 700 "$out" 2>/dev/null
  : > "$out/listeners.tsv"; : > "$out/probes.tsv"
  printf 'address\tport\tclass\tprocess\n' >> "$out/listeners.tsv"
  exposed=0
  # --- 1. who listens where --------------------------------------------------------------------------------------
  while read -r _state _rq _sq local _peer proc; do
    port=${local##*:}; addr=${local%:*}; addr=${addr#[}; addr=${addr%]}
    case $addr in
      127.*|::1) cls=loopback ;;
      0.0.0.0|'*'|::) cls=WILDCARD ;;
      *) cls=interface ;;
    esac
    name=$(printf '%s' "$proc" | sed -n 's/.*users:(("\([^"]*\)".*/\1/p'); [ -n "$name" ] || name=-
    printf '%s\t%s\t%s\t%s\n' "$addr" "$port" "$cls" "$name" >> "$out/listeners.tsv"
    # sshd (22) is the one wildcard listener the gate allows; the local resolver stub on 127.0.0.5x is loopback anyway.
    if [ "$cls" != loopback ] && [ "$port" != 22 ]; then exposed=$((exposed + 1)); fi
  done < <(ss -ltnpH 2>/dev/null)
  # --- 2. does each probe port answer on each of the host's own addresses? ---------------------------------------
  addrs=$(ip -o -4 addr show scope global 2>/dev/null | awk '{split($4,a,"/"); print a[1]}')
  printf 'address\tport\tresult\n' >> "$out/probes.tsv"
  for a in $addrs; do
    for p in $CORE_PORTS $OTHER_PORTS; do
      code=$(curl -sS -o /dev/null --connect-timeout 3 --max-time 6 -w '%{http_code}' "http://$a:$p/" 2>/dev/null); rc=$?
      case $rc in
        0) res="ANSWERS http $code" ;;
        7) res="refused" ;;
        28) res="timeout" ;;
        *) res="curl-exit-$rc" ;;
      esac
      printf '%s\t%s\t%s\n' "$a" "$p" "$res" >> "$out/probes.tsv"
    done
  done
  answering=$(grep -c 'ANSWERS' "$out/probes.tsv" || true)
  {
    echo "probe-exposure host  label=$label  at=$stamp  host=$(hostname)"
    echo "addresses probed (host side): $(echo $addrs)   (the second interface 16.1.15.2/30 is included when present)"
    echo "listeners open beyond loopback, excluding sshd: $exposed"
    awk -F'\t' 'NR>1 && $3!="loopback" && $2!=22 {print "  OPEN  " $1 ":" $2 "  " $3 "  " $4}' "$out/listeners.tsv"
    echo "probe ports that answered on a non-loopback address: $answering"
    awk -F'\t' '$3 ~ /^ANSWERS/ {print "  ANSWERS  " $1 ":" $2 "  " $3}' "$out/probes.tsv"
    if [ "$exposed" -eq 0 ] && [ "$answering" -eq 0 ]; then echo "RESULT: loopback only"; else echo "RESULT: EXPOSED"; fi
  } | tee "$out/summary.txt"
  echo "saved to $out"
  [ "$exposed" -eq 0 ] && [ "$answering" -eq 0 ]; exit $(( $? ))
  ;;
laptop)
  out=${out:-./exposure-$label-$stamp}
  mkdir -p "$out"
  printf 'target\tport\ttcp\thttp\n' > "$out/probes.tsv"
  answering=0
  for p in $CORE_PORTS $OTHER_PORTS; do
    tcp=n/a
    if command -v nc >/dev/null 2>&1; then
      if nc -z -w 3 "$target" "$p" >/dev/null 2>&1; then tcp=open; else tcp=closed; fi
    fi
    code=$(curl -sS -o /dev/null --connect-timeout 3 --max-time 6 -w '%{http_code}' "http://$target:$p/" 2>/dev/null); rc=$?
    case $rc in 0) http="ANSWERS $code"; answering=$((answering + 1)) ;; 7) http=refused ;; 28) http=timeout ;; *) http=curl-exit-$rc ;; esac
    printf '%s\t%s\t%s\t%s\n' "$target" "$p" "$tcp" "$http" >> "$out/probes.tsv"
  done
  {
    echo "probe-exposure laptop  label=$label  at=$stamp  target=$target (over the VPN)"
    echo "ports that answered an HTTP request from the laptop: $answering"
    awk -F'\t' 'NR>1 && $4 ~ /^ANSWERS/ {print "  ANSWERS  " $1 ":" $2 "  tcp=" $3 "  " $4}' "$out/probes.tsv"
    [ "$answering" -eq 0 ] && echo "RESULT: nothing answers from here" || echo "RESULT: reachable from the laptop"
  } | tee "$out/summary.txt"
  echo "saved to $out"
  [ "$answering" -eq 0 ]; exit $(( $? ))
  ;;
*)
  echo "usage: probe-exposure.sh host|laptop [--label before|after] [--out DIR] [--host ADDR]" >&2; exit 2 ;;
esac
