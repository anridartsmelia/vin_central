#!/usr/bin/env bash
# Cron installer: THE ONLY THING THAT EDITS THE USER CRONTAB. RUNS ON THE HOST ONLY.
#
#   cron-install.sh              dry run: prints the block it would install and the diff against the current crontab
#   cron-install.sh --install    installs/refreshes the managed block
#   cron-install.sh --uninstall  removes the managed block
#   cron-install.sh --status     shows the managed block as installed
#   cron-install.sh --selftest   proves cron fires: adds ONE temporary every-minute heartbeat line to the block, waits
#                                (max 150 s) for it to write backup.log, then reinstalls the block without it
#
# The block (between the two marker lines) is built from ~/platform/cron.d/*.cron. Everything outside the markers in the
# crontab is left exactly as it was. Each change first saves the previous crontab to
# ~/platform/rollback/crontab.before.<UTC stamp> (rollback: `crontab <that file>`, or `crontab -r` if it is empty).
# Every active fragment line is validated: five schedule fields and a command under ~/platform/tools/; environment
# assignments (which would change the other entries) and @-shortcuts are refused.
set -u
set -o pipefail
umask 077
[ "$(uname -s)" = Linux ] || { echo "cron-install.sh: refusing to run here (host only)" >&2; exit 2; }
export PATH=/usr/local/bin:/usr/bin:/bin LC_ALL=C

FRAG_DIR=${CRON_FRAGMENTS:-$HOME/platform/cron.d}
RB_DIR=$HOME/platform/rollback
BEGIN='# >>> vin-platform cron (managed by ~/platform/tools/cron-install.sh; edit ~/platform/cron.d/*.cron, not this block) >>>'
END='# <<< vin-platform cron <<<'
MODE=dry; EXTRA_LINE=""
case "${1:-}" in
  "") MODE=dry;; --install) MODE=install;; --uninstall) MODE=uninstall;; --status) MODE=status;; --selftest) MODE=selftest;;
  *) echo "usage: $0 [--install|--uninstall|--status|--selftest]" >&2; exit 2;;
esac
die() { echo "cron-install.sh: $*" >&2; exit 1; }
TMP=$(mktemp -d "${TMPDIR:-/tmp}/cron-install.XXXXXX") || die "mktemp failed"
trap 'rm -rf "$TMP"' EXIT

current() { crontab -l 2>/dev/null || true; }
strip_block() { awk -v b="# >>> vin-platform cron" -v e="# <<< vin-platform cron" '
  index($0, b) == 1 { skip = 1; next }
  index($0, e) == 1 { skip = 0; next }
  !skip { print }'; }

build_block() { # prints the block (markers included) from the fragments, validating every active line
  local f line n=0
  echo "$BEGIN"
  for f in "$FRAG_DIR"/*.cron; do
    [ -e "$f" ] || continue
    echo "# --- fragment: $(basename "$f") ---"
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in ""|"#"*) echo "$line"; continue;; esac
      [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]] && die "$f: environment assignment refused: $line"
      [[ "$line" =~ ^([0-9*/,-]+[[:space:]]+){5}[^[:space:]] ]] || die "$f: not a 5-field cron line: $line"
      case "$line" in *'$HOME/platform/tools/'*|*"$HOME/platform/tools/"*) :;; *) die "$f: command is not under ~/platform/tools/: $line";; esac
      echo "$line"; n=$((n+1))
    done < "$f"
  done
  [ -n "$EXTRA_LINE" ] && { echo "# --- TEMPORARY selftest line (removed automatically) ---"; echo "$EXTRA_LINE"; }
  echo "$END"
  [ $n -gt 0 ] || die "no active cron lines found in $FRAG_DIR/*.cron"
}

save_before() { # sets BEFORE_FILE
  mkdir -p "$RB_DIR"
  BEFORE_FILE="$RB_DIR/crontab.before.$(date -u +%Y%m%dT%H%M%SZ)"
  current > "$BEFORE_FILE"
}
install_crontab() { # $1 = file with the complete new crontab
  crontab "$1" || die "crontab install failed"
}
compose() { # new crontab = current minus managed block, plus new block (if any)
  { current | strip_block; [ "$1" = block ] && build_block; } > "$TMP/new.cron"
}

case "$MODE" in
  status)
    current | awk -v b="# >>> vin-platform cron" -v e="# <<< vin-platform cron" 'index($0,b)==1{p=1} p{print} index($0,e)==1{p=0}'
    exit 0;;
  dry)
    compose block || exit 1
    current > "$TMP/cur.cron"
    echo "== block that would be installed =="; build_block
    echo "== diff against the current crontab (+ = added) =="; diff "$TMP/cur.cron" "$TMP/new.cron" || true
    echo "(dry run; use --install)"; exit 0;;
  install)
    compose block || exit 1
    save_before
    current > "$TMP/cur.cron"
    install_crontab "$TMP/new.cron"
    echo "previous crontab saved to $BEFORE_FILE"
    current > "$TMP/after.cron"
    echo "== added/changed lines =="
    if cmp -s "$TMP/cur.cron" "$TMP/after.cron"; then echo "(no change)"; else diff "$TMP/cur.cron" "$TMP/after.cron" | grep '^[<>]'; fi
    exit 0;;
  uninstall)
    compose none || exit 1
    save_before
    if [ -s "$TMP/new.cron" ]; then install_crontab "$TMP/new.cron"; else crontab -r 2>/dev/null || true; fi
    echo "managed block removed; previous crontab saved to $BEFORE_FILE"; exit 0;;
  selftest)
    LOGF=${BACKUP_ROOT:-$HOME/backups}/backup.log
    TOKEN="selftest-$(date -u +%Y%m%dT%H%M%SZ)"
    # the real block must already be installed (so what we remove afterwards is exactly the extra line)
    current | grep -qF "$BEGIN" || die "install the block first (--install)"
    save_before
    EXTRA_LINE="* * * * * \$HOME/platform/tools/backup/heartbeat.sh $TOKEN >> \$HOME/backups/backup.log 2>&1"
    compose block || exit 1
    restore_clean() { EXTRA_LINE=""; compose block && install_crontab "$TMP/new.cron" && echo "selftest line removed"; }
    trap 'restore_clean; rm -rf "$TMP"' EXIT
    install_crontab "$TMP/new.cron"
    echo "temporary every-minute heartbeat line installed (token $TOKEN); waiting for cron ..."
    for i in $(seq 1 30); do
      sleep 5
      if grep -qF "token=$TOKEN" "$LOGF" 2>/dev/null; then echo "CRON FIRED: $(grep -F "token=$TOKEN" "$LOGF" | head -1)"; FIRED=1; break; fi
    done
    [ "${FIRED:-0}" = 1 ] || { echo "cron did NOT fire within 150 s" >&2; exit 1; }
    exit 0;;
esac
