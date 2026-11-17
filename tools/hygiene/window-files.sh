#!/usr/bin/env bash
# tools/hygiene/window-files.sh - the FILE part of the D1 window, as one tested tool. HOST ONLY.
# PREPARED, NOT APPLIED to live. `save` and `allow` write only under ~/platform; `install` and `restore` write into the live
# apps/backend and are meant for the window (WINDOW-RUNBOOK.md W1 and W3, section 6) with the API stopped.
#
#   window-files.sh save STAMP      copy the live dist and the five source files to ~/platform/rollback/p02-STAMP/{dist.prev,src.orig}
#   window-files.sh install         install the five patched source files AND the tested dist. Refuses unless live-build-check says
#                                   "before" (or already "after"); verifies "after" at the end. Each file is written next to the
#                                   target and renamed over it (atomic); the dist is rsync -a --delete from the tested build.
#   window-files.sh restore STAMP   put the saved source files and dist back; verifies "before"
#   window-files.sh allow           add to ~/platform/run/live-allow.txt (keeping its other lines): the five source files and the dist directory, which
#                                   is what tools/stage/live-untouched.sh may find changed after the window (nothing else)
#   window-files.sh disallow        remove that file (after a rollback)
# The five source files are the owned paths and P0.3: apps/backend/src/main.ts, src/auth/auth.module.ts,
# src/auth/jwt.strategy.ts, src/workers/worker-jobs.controller.ts and scripts/seed-dev-users.js.
# Test knobs (scratch copies only): LBC_BACKEND, WINDOW_ROLLBACK_DIR, WINDOW_ALLOW_FILE.
set -u
[ "$(uname -s)" = Linux ] || { echo "host only" >&2; exit 2; }
P=$HOME/platform; B=${LBC_BACKEND:-$HOME/VIN-Intelligence-Platform-Docs/apps/backend}; STAGED=$P/scratch/api-build
RB=${WINDOW_ROLLBACK_DIR:-$P/rollback}; ALLOW=${WINDOW_ALLOW_FILE:-$P/run/live-allow.txt}
FILES="src/main.ts src/auth/auth.module.ts src/auth/jwt.strategy.ts src/workers/worker-jobs.controller.ts scripts/seed-dev-users.js"
CHK=$P/tools/hygiene/live-build-check.sh
die() { echo "window-files: $*" >&2; exit 1; }
chk() { LBC_BACKEND=$B bash "$CHK" --expect "$1" | sed 's/^/  /'; }
cmd=${1:-}
case "$cmd" in
  save)
    st=${2:?stamp}; d=$RB/p02-$st; mkdir -p "$d/src.orig"
    [ -e "$d/dist.prev" ] && die "$d/dist.prev exists already"
    chk before >/dev/null || die "the live source and dist are not in the 'before' state; not saving a mixed state as the rollback source"
    cp -a "$B/dist" "$d/dist.prev"
    for f in $FILES; do mkdir -p "$d/src.orig/$(dirname "$f")"; cp -p "$B/$f" "$d/src.orig/$f"; done
    cp -p "$B/scripts/seed-dev-users.js" "$d/seed-dev-users.js.orig"   # where scratch-api-test.sh finds the old constant after the window
    echo "saved dist.prev ($(find "$d/dist.prev" -type f | wc -l) files) and $(echo $FILES | wc -w) source files in $d";;
  install)
    s=$(chk either) ; echo "$s"; echo "$s" | grep -q 'mixed' && die "refusing: source and dist already disagree"
    if echo "$s" | grep -q 'state: after'; then echo "already installed"; exit 0; fi
    for f in $FILES; do
      [ -f "$STAGED/$f" ] || die "staged $f missing"
      cp "$STAGED/$f" "$B/$f.new.$$" && chmod --reference="$B/$f" "$B/$f.new.$$" && mv -f "$B/$f.new.$$" "$B/$f" || die "could not install $f"
    done
    rsync -a --delete "$STAGED/dist/" "$B/dist/" || die "dist copy failed"
    chk after || die "after the install the live build is not the tested one; run restore"
    echo "installed: five source files and the tested dist";;
  restore)
    st=${2:?stamp}; d=$RB/p02-$st; [ -d "$d/dist.prev" ] && [ -d "$d/src.orig" ] || die "no saved state in $d"
    for f in $FILES; do cp -p "$d/src.orig/$f" "$B/$f.rb.$$" && mv -f "$B/$f.rb.$$" "$B/$f" || die "could not restore $f"; done
    rsync -a --delete "$d/dist.prev/" "$B/dist/" || die "dist restore failed"
    chk before || die "after the restore the live build is not the original"
    echo "restored the original source files and dist from $d";;
  allow)
    # merge: keep what is already listed (chmod-env.sh adds the .env files it changes), add the window's files, no duplicates
    mkdir -p "$(dirname "$ALLOW")"; { [ -f "$ALLOW" ] && cat "$ALLOW"; for f in $FILES; do echo "$B/$f"; done; echo "$B/dist/"; } | awk 'NF && !s[$0]++' > "$ALLOW.tmp"
    mv "$ALLOW.tmp" "$ALLOW"; chmod 600 "$ALLOW"
    echo "wrote $ALLOW:"; sed 's/^/  /' "$ALLOW";;
  disallow) rm -f "$ALLOW"; echo "removed $ALLOW";;
  *) sed -n '2,19p' "$0"; exit 2;;
esac
