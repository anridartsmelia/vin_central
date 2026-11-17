#!/usr/bin/env bash
# tools/hygiene/live-build-check.sh - do the live API's SOURCE and its built DIST agree? (review; HOST ONLY; read only.)
#
# Why: ~/restart.sh (and `sync-server.sh --restart`) run `npx nest build` in the LIVE apps/backend and start whatever that builds.
# If the window installs only the new dist and leaves the old source, the next restart silently rebuilds the OLD code: the API binds
# 0.0.0.0:3001 again, the old default JWT secret and the non-constant-time worker-token compare come back. So the window installs the
# five patched source files together with the dist, and this check proves the pair is consistent.
#
#   live-build-check.sh --make-manifests      write the two source manifests (old = the live mirror today, new = the staged build's source)
#   live-build-check.sh --expect before|after|either
#       before : the five source files are the OLD ones AND the dist equals the live-dist manifest (nothing installed yet)
#       after  : the five source files are the NEW ones AND the dist equals the tested staged build (the window is installed)
#       either : one of the two, never a mix
#   Exit 0 consistent as expected, 1 not (a MIX is the dangerous state: a restart would rebuild different code from the dist), 2 error.
#
# The files (relative to apps/backend): src/main.ts src/auth/auth.module.ts src/auth/jwt.strategy.ts
#   src/workers/worker-jobs.controller.ts scripts/seed-dev-users.js
set -u
[ "$(uname -s)" = Linux ] || { echo "host only" >&2; exit 2; }
P=$HOME/platform; B=${LBC_BACKEND:-$HOME/VIN-Intelligence-Platform-Docs/apps/backend}; S=$P/scratch   # LBC_BACKEND: test knob (a scratch copy)
FILES="src/main.ts src/auth/auth.module.ts src/auth/jwt.strategy.ts src/workers/worker-jobs.controller.ts scripts/seed-dev-users.js"
OLDM=$S/api-build.src.old.sha256; NEWM=$S/api-build.src.new.sha256
DIST_OLD=$S/live-dist.before.sha256; DIST_NEW=$S/api-build.dist.sha256
mode=${1:-}; expect=${2:-either}
if [ "$mode" = --make-manifests ]; then
  [ -e "$OLDM" ] || [ -e "$NEWM" ] && { echo "manifests exist ($OLDM, $NEWM); delete them first to regenerate"; exit 2; }
  # old = the live mirror, accepted only while it still equals what P0.7 recorded (so a half-edited mirror is never recorded as 'old')
  ( cd "$B" && sha256sum $FILES ) > "$OLDM.tmp"
  while read -r h f; do grep -q "^$h  apps/backend/$f\$" "$P/baseline/src-sha256/VIN-Intelligence-Platform-Docs.txt" || { echo "live $f does not equal the P0.7 baseline: not recording it as the old version"; rm -f "$OLDM.tmp"; exit 2; }; done < "$OLDM.tmp"
  ( cd "$S/api-build" && sha256sum $FILES ) > "$NEWM.tmp" || { rm -f "$OLDM.tmp" "$NEWM.tmp"; exit 2; }
  mv "$OLDM.tmp" "$OLDM"; mv "$NEWM.tmp" "$NEWM"; chmod 600 "$OLDM" "$NEWM"
  echo "wrote $OLDM and $NEWM"; join -j2 <(sort -k2 "$OLDM") <(sort -k2 "$NEWM") | awk '{print ($2==$3 ? "same   " : "differs") " " $1}'; exit 0
fi
[ "$mode" = --expect ] || { sed -n '2,22p' "$0"; exit 2; }
[ -f "$OLDM" ] && [ -f "$NEWM" ] || { echo "no manifests: run with --make-manifests first"; exit 2; }
src_state() { # -> old | new | mix
  local nold=0 nnew=0 n=0 f h o w
  for f in $FILES; do
    n=$((n+1)); h=$(sha256sum "$B/$f" 2>/dev/null | cut -d' ' -f1)
    o=$(awk -v f="$f" '$2==f{print $1}' "$OLDM"); w=$(awk -v f="$f" '$2==f{print $1}' "$NEWM")
    [ "$h" = "$o" ] && nold=$((nold+1)); [ "$h" = "$w" ] && nnew=$((nnew+1))
  done
  [ "$nold" = "$n" ] && { echo old; return; }; [ "$nnew" = "$n" ] && { echo new; return; }; echo mix
}
dist_state() { # -> old | new | mix  (file set and content, as `find . -type f | sort | xargs sha256sum` records it)
  local cur; cur=$( cd "$B/dist" 2>/dev/null && find . -type f | sort | xargs sha256sum )
  [ -n "$cur" ] || { echo mix; return; }
  [ "$cur" = "$(cat "$DIST_OLD")" ] && { echo old; return; }
  [ "$cur" = "$(cat "$DIST_NEW")" ] && { echo new; return; }
  echo mix
}
s=$(src_state); d=$(dist_state)
echo "live-build-check: source files: $s;  dist: $d"
verdict=1
case "$s/$d" in
  old/old) state=before;;
  new/new) state=after;;
  *) state=mixed;;
esac
echo "live-build-check: state: $state"
case "$expect/$state" in
  before/before|after/after|either/before|either/after) echo "live-build-check: OK ($state, as expected)"; verdict=0;;
  *) echo "live-build-check: FAIL (expected $expect, found $state)"
     if [ "$state" = mixed ]; then
       echo "  DANGER: source and dist disagree. A restart.sh or sync-server --restart would rebuild the dist from this source and start different code."
       echo "  source old+dist new: the window installed only the dist (reinstall the five source files from the runbook step W3)."
       echo "  source new+dist old: the source was installed but the dist was not (or someone rebuilt). Rebuild in ~/platform/scratch/api-build and reinstall both."
     fi;;
esac
exit $verdict
