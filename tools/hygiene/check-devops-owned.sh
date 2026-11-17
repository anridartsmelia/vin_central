#!/usr/bin/env bash
# Fails if a DevOps-owned file was changed, removed or added since deploy/devops-owned.sha256.
#
#   tools/hygiene/check-devops-owned.sh [REPO_ROOT]      (default: the repo this script is in)
#
# Exit 0: every listed file matches AND no unlisted DevOps-owned file exists.
# Exit 1: a mismatch, a missing file or a new file (each is printed).
# Exit 2: the manifest is missing. Works with GNU sha256sum or macOS shasum. Reads files only.
set -eu
root=${1:-$(cd "$(dirname "$0")/../.." && pwd)}
man="$root/deploy/devops-owned.sha256"
[ -f "$man" ] || { echo "check-devops-owned: $man is missing" >&2; exit 2; }
if command -v sha256sum >/dev/null 2>&1; then chk() { sha256sum -c -; } ; else chk() { shasum -a 256 -c -; }; fi
cd "$root"
fail=0
# 1. every listed file still has its checksum
tmp=$(mktemp)
if ! grep -v '^#' "$man" | grep -v '^$' | chk > "$tmp" 2>&1; then
  fail=1; grep -v ': OK$' "$tmp" || true
fi
rm -f "$tmp"
# 2. no DevOps-owned file exists that the manifest does not know
listed=$(grep -v '^#' "$man" | grep -v '^$' | sed -E 's/^[0-9a-f]{64} [ *]//' | LC_ALL=C sort)
present=$(for app in apps/backend apps/frontend apps/scrapers; do
  for f in Dockerfile .dockerignore .gitlab-ci.yml nginx.conf; do [ -f "$app/$f" ] && echo "$app/$f"; done
  [ -d "$app/docker-entrypoint.d" ] && find "$app/docker-entrypoint.d" -type f
done | LC_ALL=C sort)
extra=$(LC_ALL=C comm -13 <(echo "$listed") <(echo "$present"))
if [ -n "$extra" ]; then fail=1; echo "$extra" | sed 's/^/NEW (not in manifest): /'; fi
if [ $fail -eq 0 ]; then echo "devops-owned: OK ($(echo "$listed" | wc -l | tr -d ' ') files unchanged)"; else echo "devops-owned: FAILED - these files are DevOps's; send a request instead of editing (docs/devops-owned-files.md)" >&2; fi
exit $fail
