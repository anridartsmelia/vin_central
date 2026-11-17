#!/usr/bin/env bash
# tools/ci-host.sh - the verification harness: "verified on host" means this harness plus the named probes.
#
#   tools/ci-host.sh [--detach] <package|all>
#
# On the LAPTOP it only ssh's to the host (VIN_HOST, from the environment or tools/host.env) and runs the host copy
# (~/platform/tools/ci-host.sh); nothing runs locally.
# On the HOST it runs the package's verification script and writes
#     ~/platform/logs/ci/<pkg>.<UTC stamp>.log     everything the script printed
#     ~/platform/logs/ci/<pkg>.<UTC stamp>.exit    its exit code, one line (0 = green)
# Package scripts are looked up in this order:
#     ~/platform/tools/ci/<pkg>.sh                 (packages ship tools/ci/<pkg>.sh; P1.4 ships models.sh)
#     ~/platform/current-stage/tools/ci/<pkg>.sh   (the active release)
#     built in:  P0.4 -> tools/stage/verify-p04.sh,  live-untouched -> tools/stage/live-untouched.sh
# `all` runs the built-ins and every tools/ci/*.sh in name order, each with its own log and exit file, then an all.* summary; its exit
# code is non-zero when any package failed. --detach (host only) starts the run in the background and returns at once: poll the .exit file.
# Scripts run at nice 10. They must be read-only against the live trees; the live-untouched gate runs at every phase gate.
if [ "$(uname -s)" != Linux ]; then
  REPO=$(cd "$(dirname "$0")/.." && pwd)
  [ -n "${VIN_HOST:-}" ] || { [ -f "$REPO/tools/host.env" ] && VIN_HOST=$(sed -n 's/^VIN_HOST=//p' "$REPO/tools/host.env" | tail -1); }
  [ -n "${VIN_HOST:-}" ] || { echo "ci-host: set VIN_HOST=user@host, or put it in tools/host.env (see tools/host.env.example)" >&2; exit 2; }
  H=$VIN_HOST
  args=""
  for a in "$@"; do
    echo "$a" | grep -Eq '^(--detach|[A-Za-z0-9._-]+)$' || { echo "ci-host: bad argument '$a'" >&2; exit 2; }
    args="$args $a"
  done
  exec ssh -o BatchMode=yes -o ConnectTimeout=10 "$H" "\$HOME/platform/tools/ci-host.sh$args"
fi

PLATFORM=$HOME/platform
CI=$PLATFORM/logs/ci
mkdir -p "$CI"
DETACH=0
[ "${1:-}" = --detach ] && { DETACH=1; shift; }
PKG=${1:-}
[ -n "$PKG" ] && [[ "$PKG" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "usage: ci-host.sh [--detach] <package|all>" >&2; exit 2; }

builtin_script() {
  case "$1" in
    P0.4) echo "$PLATFORM/tools/stage/verify-p04.sh";;
    live-untouched) echo "$PLATFORM/tools/stage/live-untouched.sh";;
  esac
}
find_script() {
  local p=$1 c
  for c in "$PLATFORM/tools/ci/$p.sh" "$PLATFORM/current-stage/tools/ci/$p.sh" "$(builtin_script "$p")"; do
    [ -n "$c" ] && [ -f "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}

run_one() { # package -> exit code of the script; writes its own .log and .exit
  local p=$1 s ts log ex rc
  ts=$(date -u +%Y%m%dT%H%M%SZ); log=$CI/$p.$ts.log; ex=$CI/$p.$ts.exit
  if ! s=$(find_script "$p"); then
    { echo "ci-host: no verification script for package '$p' (looked for tools/ci/$p.sh)"; } > "$log"; echo 2 > "$ex"; cat "$log" >&2; return 2
  fi
  {
    echo "== ci-host $p  $(date -u +%FT%TZ)  host $(hostname)  script $s  sha256 $(sha256sum "$s" | cut -c1-16)"
    nice -n 10 bash "$s"
    echo "== exit code: $?"
  } > "$log" 2>&1
  rc=$(sed -n 's/^== exit code: //p' "$log" | tail -1)
  echo "${rc:-1}" > "$ex"
  echo "ci-host: $p exit ${rc:-1}  log $log"
  return "${rc:-1}"
}

run_all() {
  local ts fails=0 p s list names
  ts=$(date -u +%Y%m%dT%H%M%SZ)
  names="P0.4 live-untouched"
  for s in "$PLATFORM"/tools/ci/*.sh "$PLATFORM"/current-stage/tools/ci/*.sh; do
    [ -f "$s" ] || continue
    p=$(basename "$s" .sh)
    case " $names " in *" $p "*) :;; *) names="$names $p";; esac
  done
  : > "$CI/all.$ts.log"
  for p in $names; do
    run_one "$p" >> "$CI/all.$ts.log" 2>&1 || fails=$((fails+1))
    tail -1 "$CI/all.$ts.log"
  done
  echo "== all: $fails failing package(s) of $(echo $names | wc -w)" | tee -a "$CI/all.$ts.log"
  echo "$fails" > "$CI/all.$ts.exit"
  [ "$fails" = 0 ]
}

if [ "$DETACH" = 1 ]; then
  out=$CI/$PKG.run.$(date -u +%Y%m%dT%H%M%SZ).out
  setsid nohup "$0" "$PKG" > "$out" 2>&1 < /dev/null &
  echo "ci-host: $PKG started detached; poll: ls -t $CI/$PKG.*.exit | head -1 | xargs cat   (run output: $out)"
  exit 0
fi

if [ "$PKG" = all ]; then run_all; exit $?; fi
run_one "$PKG"
exit $?
