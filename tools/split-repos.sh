#!/usr/bin/env bash
# Split this monorepo into the three GitLab repositories, preserving history.
#
#   ./tools/split-repos.sh ~/vin-split
#   cd ~/vin-split/vin-central-backend && git remote add origin git@gitlab.com:org/vin-central-backend.git && git push -u origin main
#
# Layout produced:
#   vin-central-backend    apps/backend at the root, plus deploy/ and docs/
#   vin-central-frontend   apps/frontend at the root
#   vin-central-scrapers   apps/scrapers at the root
#
# deploy/ and docs/ ride with the backend because the manifests reference all
# three images and belong to no single app.
#
# Each app's .gitlab-ci.yml is already written for its folder being the repo
# root, so no path rewriting is needed.
#
# Re-runnable: the output directory is recreated from scratch each time.
set -euo pipefail

OUT="${1:-}"
if [[ -z "$OUT" ]]; then
  echo "usage: tools/split-repos.sh <output-dir>" >&2
  exit 2
fi

SRC="$(cd "$(dirname "$0")/.." && pwd)"
cd "$SRC"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "ERROR: commit or stash your changes first — split works from committed history." >&2
  exit 1
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
mkdir -p "$OUT"

# ---------------------------------------------------------------- one repo
# $1 target repo name, $2 primary subtree path, $3.. extra dirs kept at root
split_one() {
  local name="$1" path="$2"; shift 2
  local extras=("$@")
  local dest="$OUT/$name"

  echo
  echo "── $name  (from $path)"
  rm -rf "$dest"

  # git subtree split rewrites history so `path` becomes the repo root.
  local tmp_branch="split-${name}-$$"
  git subtree split --prefix="$path" -b "$tmp_branch" >/dev/null

  git init -q "$dest"
  git -C "$dest" symbolic-ref HEAD refs/heads/main
  git -C "$dest" fetch -q "$SRC" "$tmp_branch"
  git -C "$dest" reset -q --hard FETCH_HEAD
  git branch -q -D "$tmp_branch"

  # Extra top-level directories (deploy/, docs/) copied in as a follow-up
  # commit — subtree can only rewrite one prefix at a time.
  if ((${#extras[@]})); then
    for dir in "${extras[@]}"; do
      [[ -d "$SRC/$dir" ]] || continue
      mkdir -p "$dest/$dir"
      # -a preserves the executable bit on the helper scripts.
      cp -a "$SRC/$dir/." "$dest/$dir/"
    done
    git -C "$dest" add -A
    git -C "$dest" commit -q -m "Add ${extras[*]} (shared deployment + documentation)

Kubernetes manifests reference all three service images, so they live with
the backend rather than being duplicated across repositories."
  fi

  local commits files
  commits=$(git -C "$dest" rev-list --count HEAD)
  files=$(git -C "$dest" ls-files | wc -l | tr -d ' ')
  echo "   $commits commit(s), $files files → $dest"
}

echo "Splitting $SRC (branch $BRANCH) into $OUT"

split_one vin-central-backend  apps/backend  deploy docs
split_one vin-central-frontend apps/frontend
split_one vin-central-scrapers apps/scrapers

cat <<EOF

Done. Next:

  cd $OUT/<repo>
  git remote add origin git@gitlab.com:<org>/<repo>.git
  git push -u origin main

Then in each GitLab project set the CI/CD variables:
  KUBE_CONFIG      base64-encoded kubeconfig   (masked + protected)
  KUBE_NAMESPACE   vin-central                 (optional)

Secrets are NOT in these repos (.env files are gitignored). Generate the
Kubernetes Secrets with deploy/make-secrets.sh — see deploy/DEVOPS.md.
EOF
