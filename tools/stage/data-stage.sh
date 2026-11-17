#!/usr/bin/env bash
# tools/stage/data-stage.sh - the STAGE DATA ROOT ~/platform/data. RUNS ON THE HOST ONLY.
#
#   data-stage.sh build     cp -a derived, vincentral, reference, snapshots from the live data root (read-only on the live side).
#                           vincentral/<id>/results/models holds the champion fit set (60 pickles), so the stage starts with 0 refits.
#                           NOT copied: checkpoints, dealers (raw, PII), migrate (holds a database dump).
#   data-stage.sh verify    sha256 of every copied file, live versus stage; sizes; symlinks; modes
#   data-stage.sh sizes     du / file counts only
#
# The copy is built as <dir>.partial and renamed, never over an existing stage directory. The live tree is only READ.
# Provenance and the sha256 lists are written to ~/platform/run/stage-data.* (outside the data root, so the root stays a pure
# registry input for P1.3). Run nice/ionice and detached (it copies about 0.5 GB).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=data-stage
. "$HERE/lib.sh"
need_cmds cp sha256sum find du realpath

DIRS="derived vincentral reference snapshots"
NOT_COPIED="checkpoints dealers migrate"
SRC=$LIVE_DATA_ROOT
DST=$STAGE_DATA
umask 022

guard() {
  [ -d "$SRC" ] || die "live data root $SRC not found"
  case "$(realpath -m -- "$DST")" in "$(realpath -m -- "$PLATFORM")"/data) :;; *) die "refusing: stage data root must be $PLATFORM/data";; esac
  path_in_live "$DST" && die "refusing: $DST resolves into a live tree"
  [ "$(realpath -m -- "$DST")" != "$(realpath -m -- "$SRC")" ] || die "refusing: source and destination are the same"
}

cmd_build() {
  guard
  mkdir -p "$DST" "$RUN" "$LOGS"
  local d t0 sz
  for d in $DIRS; do
    [ -d "$SRC/$d" ] || die "live data root has no $d"
    if [ -e "$DST/$d" ]; then log "build: $d already present in the stage data root (left unchanged)"; continue; fi
    rm -rf "$DST/$d.partial"
    t0=$(date +%s)
    cp -a "$SRC/$d" "$DST/$d.partial" || die "cp -a $d failed"
    mv "$DST/$d.partial" "$DST/$d"
    sz=$(du -sb "$DST/$d" | cut -f1)
    log "build: copied $d ($sz bytes, $(find "$DST/$d" -type f | wc -l) files) in $(( $(date +%s) - t0 )) s"
  done
  for d in $NOT_COPIED; do [ -e "$DST/$d" ] && die "$DST/$d must not exist (checkpoints, dealers and migrate are never copied)"; done
  {
    echo "stage data root built $(date -u +%FT%TZ)"
    echo "source: $SRC (read only)"
    echo "copied: $DIRS"
    echo "not copied: $NOT_COPIED"
  } > "$RUN/stage-data.provenance.txt"
  cmd_verify
}

manifest() { # $1 = root, $2 = out ; relative paths, sorted, sha256
  ( cd "$1" && for d in $DIRS; do find "$d" -type f -print0; done | sort -z | xargs -0 -r sha256sum ) > "$2"
}

cmd_verify() {
  guard
  local rc=0 d
  for d in $DIRS; do [ -d "$DST/$d" ] || { echo "FAIL: $DST/$d missing"; rc=1; }; done
  [ "$rc" = 0 ] || return 1
  nice -n 10 ionice -c3 bash -c "$(declare -f manifest); DIRS='$DIRS'; manifest '$SRC' '$RUN/stage-data.live.sha256'; manifest '$DST' '$RUN/stage-data.stage.sha256'"
  local nl ns
  nl=$(wc -l < "$RUN/stage-data.live.sha256"); ns=$(wc -l < "$RUN/stage-data.stage.sha256")
  if cmp -s "$RUN/stage-data.live.sha256" "$RUN/stage-data.stage.sha256"; then
    echo "ok: sha256 of all $ns copied files equal live (live $nl files, stage $ns files)"
  else
    echo "FAIL: stage differs from live (live $nl files, stage $ns files):"
    diff "$RUN/stage-data.live.sha256" "$RUN/stage-data.stage.sha256" | head -20
    rc=1
  fi
  # the live files may legitimately have changed since the copy: report that separately (informational)
  for d in $NOT_COPIED; do [ -e "$DST/$d" ] && { echo "FAIL: $DST/$d exists"; rc=1; }; done
  echo "symlinks in the stage data root: $(find "$DST" -type l | wc -l)  (live: $(find "$SRC/derived" "$SRC/vincentral" "$SRC/reference" "$SRC/snapshots" -type l | wc -l))"
  echo "champion fits present: $(find "$DST/vincentral" -path '*/results/models/*' -name '*.pkl' | wc -l) pickles under vincentral/*/results/models (live: $(find "$SRC/vincentral" -path '*/results/models/*' -name '*.pkl' | wc -l))"
  if assert_stage_data "$DST/vincentral" && ! assert_stage_data "$SRC/derived" >/dev/null 2>&1; then
    echo "ok: assert_stage_data accepts the stage data root and rejects the live one"
  else
    echo "FAIL: assert_stage_data does not separate stage from live"; rc=1
  fi
  cmd_sizes
  return $rc
}

cmd_sizes() {
  local d
  echo "sizes (bytes, files): stage vs live"
  for d in $DIRS; do
    printf '  %-12s stage %12s %6s    live %12s %6s\n' "$d" "$(du -sb "$DST/$d" 2>/dev/null | cut -f1)" "$(find "$DST/$d" -type f 2>/dev/null | wc -l)" \
      "$(du -sb "$SRC/$d" | cut -f1)" "$(find "$SRC/$d" -type f | wc -l)"
  done
  echo "  stage data root total: $(du -sh "$DST" | cut -f1) ($(du -sb "$DST" | cut -f1) bytes); live data root (all, for context): $(du -sh "$SRC" | cut -f1)"
}

case "${1:-help}" in
  build) cmd_build;;
  verify) cmd_verify;;
  sizes) cmd_sizes;;
  *) sed -n '2,13p' "${BASH_SOURCE[0]}"; exit 2;;
esac
