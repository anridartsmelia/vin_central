#!/bin/bash
# tools/hygiene/chmod-env.sh (runs ON THE GPU HOST)
# Makes every real .env file under the live trees mode 600. It changes permissions only: it never reads a file, so no
# value is ever shown. .env.example files are left alone (they hold no values).
#
#   bash ~/platform/tools/hygiene/chmod-env.sh            # DRY RUN: lists each file and its mode
#   bash ~/platform/tools/hygiene/chmod-env.sh --apply    # chmod 600, then lists again
# Rollback: the "before" listing is saved to ~/platform/rollback/P0.3.env-modes.before; restoring is
#   while read m f; do chmod "$m" "$f"; done < ~/platform/rollback/P0.3.env-modes.before
# Same owner (the platform account) runs every service, so a 600 file stays readable by them. No restart is needed: a service reads its .env at start.
set -u
[ "$(uname -s)" = Linux ] || { echo "run this on the GPU host" >&2; exit 2; }
ROOTS=("$HOME/VIN-Intelligence-Platform-Docs" "$HOME/vin-demand-lab" "$HOME/vin-oracle" "$HOME/platform/releases")
ALLOW=${CHMOD_ENV_ALLOW:-$HOME/platform/run/live-allow.txt}; RBK=${CHMOD_ENV_ROLLBACK:-$HOME/platform/rollback}
# test knob: CHMOD_ENV_ROOTS="dir dir" replaces the roots (scratch copies only)
[ -n "${CHMOD_ENV_ROOTS:-}" ] && read -r -a ROOTS <<< "$CHMOD_ENV_ROOTS"
list() {
  for r in "${ROOTS[@]}"; do
    [ -d "$r" ] || continue
    find "$r" \( -name node_modules -o -name .git -o -name .venv \) -prune -o -type f \( -name '.env' -o -name '.env.*' \) ! -name '*.example' -print 2>/dev/null
  done
}
mkdir -p "$RBK"
files=$(list)
if [ -z "$files" ]; then echo "no .env files found"; exit 0; fi
echo "$files" | while read -r f; do printf '%s %s\n' "$(stat -c %a "$f")" "$f"; done > "$RBK/P0.3.env-modes.before.tmp"
if [ "${1:-}" != --apply ]; then
  echo "DRY RUN (nothing changed). Current modes:"; cat "$RBK/P0.3.env-modes.before.tmp"; rm -f "$RBK/P0.3.env-modes.before.tmp"
  echo "files that are NOT 600: $(echo "$files" | while read -r f; do [ "$(stat -c %a "$f")" = 600 ] || echo x; done | wc -l)"
  exit 0
fi
[ -e "$RBK/P0.3.env-modes.before" ] || mv "$RBK/P0.3.env-modes.before.tmp" "$RBK/P0.3.env-modes.before"
rm -f "$RBK/P0.3.env-modes.before.tmp"
# the files whose mode actually changes are live-tree writes: name them for tools/stage/live-untouched.sh (a chmod changes ctime) so that
# the gate lists them as allowed, not as unexpected. Staged releases under ~/platform are not live trees.
mkdir -p "$(dirname "$ALLOW")"; touch "$ALLOW"; chmod 600 "$ALLOW"
echo "$files" | while read -r f; do
  if [ "$(stat -c %a "$f")" != 600 ]; then case "$f" in "$HOME"/platform/*) :;; *) grep -qxF "$f" "$ALLOW" || echo "$f" >> "$ALLOW";; esac; fi
  chmod 600 "$f"
done
echo "AFTER:"; echo "$files" | while read -r f; do printf '%s %s\n' "$(stat -c %a "$f")" "$f"; done
bad=$(echo "$files" | while read -r f; do [ "$(stat -c %a "$f")" = 600 ] || echo x; done | wc -l)
echo "files not 600: $bad"; [ "$bad" -eq 0 ]
