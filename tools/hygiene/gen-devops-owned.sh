#!/usr/bin/env bash
# Writes deploy/devops-owned.sha256: one sha256 per DevOps-owned file, in all three apps.
#
#   tools/hygiene/gen-devops-owned.sh [REPO_ROOT]        (default: the repo this script is in)
#
# DevOps-owned = Dockerfile, .gitlab-ci.yml, nginx.conf, every file under docker-entrypoint.d/,
# and .dockerignore (DevOps's build context filter; the commit "Take DevOps's automation files
# verbatim" treats it as theirs). Run it ONLY after DevOps hands over a new version of those
# files, and commit the new manifest in the same change. Never run it to "make CI green":
# a failing check means somebody edited a file that is not ours to edit.
# See docs/devops-owned-files.md.
set -eu
root=${1:-$(cd "$(dirname "$0")/../.." && pwd)}
out="$root/deploy/devops-owned.sha256"
if command -v sha256sum >/dev/null 2>&1; then sum() { sha256sum "$@"; } ; else sum() { shasum -a 256 "$@"; }; fi
cd "$root"
list=$(for app in apps/backend apps/frontend apps/scrapers; do
  for f in Dockerfile .dockerignore .gitlab-ci.yml nginx.conf; do [ -f "$app/$f" ] && echo "$app/$f"; done
  [ -d "$app/docker-entrypoint.d" ] && find "$app/docker-entrypoint.d" -type f
done | LC_ALL=C sort)
[ -n "$list" ] || { echo "gen-devops-owned: no DevOps-owned files found under $root/apps" >&2; exit 2; }
{
  echo "# DevOps-owned files, byte for byte. Checked by tools/hygiene/check-devops-owned.sh."
  echo "# Do not edit by hand. Regenerate only when DevOps hands over new files:"
  echo "#   tools/hygiene/gen-devops-owned.sh   (see docs/devops-owned-files.md)"
  echo "# Format: sha256sum, paths relative to the repository root."
  echo "$list" | while IFS= read -r f; do sum "$f"; done
} > "$out.tmp"
mv "$out.tmp" "$out"
echo "wrote $out ($(echo "$list" | wc -l | tr -d ' ') files)"
