#!/usr/bin/env bash
# tools/demo/freeze.sh - build a FROZEN demo release from a built stage release. RUNS ON THE HOST ONLY.
#
#   freeze.sh <label> [--from STAGE_RELEASE] [--activate] [--force]
#
#   STAGE_RELEASE  a stage release label under ~/platform/releases (or a path to its platform/ directory); default: what
#                  ~/platform/current-stage points at. It must be BUILT (tools/stage/stack.sh build <label>): apps/backend/dist and
#                  apps/frontend-next/dist must exist.
#   --activate     point ~/platform/demo/current at the new release (atomic). The running demo is NOT restarted: up.sh / supervisor.sh restart does that.
#   --force        replace an existing ~/platform/demo/releases/<label> (it is moved aside, never deleted in place while it may run)
#
# What a frozen release holds (~/platform/demo/releases/<label>/, read-only after the build):
#   api/      dist/, package.json, package-lock.json, node_modules (npm ci --omit=dev, offline from the stage build's cache), demo-main.js
#   web/      the built web app (apps/frontend-next/dist)
#   chat/     the built chat app (apps/assistant-web/dist), when the stage release has one; run.sh serves it at /chat/
#   models/   the Python app (apps/models: platform_models, pyproject)
#   lab       -> ~/platform/releases/demo-<label>-lab/backend: a COPY of the staged demand-lab library. It must live under ~/platform/releases
#                because the startup assert (platform_models/startup_assert.py) accepts the library only there; its data/ is a symlink to ~/platform/data.
#   routes.base.json  the gateway table shipped with the build (the demo's own table is generated from it into ~/platform/demo/run)
#   RELEASE.txt       where it came from, when, and the sha256 list of every file (FILES.sha256)
# The Python interpreter is the shared ~/platform/venv-models (not frozen; recorded in RELEASE.txt by its pip freeze hash).
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-freeze
. "$HERE/lib.sh"
need_cmds rsync sha256sum npm node

LABEL=${1:-}; shift || true
echo "$LABEL" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$' || die "usage: freeze.sh <label> [--from STAGE_RELEASE] [--activate] [--force]"
FROM=""; ACTIVATE=0; FORCE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --from) FROM=${2:-}; shift 2;;
    --activate) ACTIVATE=1; shift;;
    --force) FORCE=1; shift;;
    *) die "unknown argument $1";;
  esac
done
LAB_SRC=${STAGE_LAB:-$PLATFORM/releases/p14/lab/backend}

if [ -z "$FROM" ]; then SRC=$(readlink -f "$PLATFORM/current-stage/platform")
elif [ -d "$FROM/apps/backend" ]; then SRC=$(readlink -f "$FROM")
else SRC=$(readlink -f "$PLATFORM/releases/$FROM/platform"); fi
[ -n "$SRC" ] && [ -d "$SRC/apps/backend" ] || die "no stage release at ${FROM:-current-stage}"
path_in_live "$SRC" && die "refusing: $SRC is inside a live tree"
case "$SRC/" in "$(readlink -f "$PLATFORM/releases")"/*) :;; *) die "refusing: $SRC is not a release under ~/platform/releases";; esac
[ -f "$SRC/apps/backend/dist/main.js" ] || die "the backend of $SRC is not built (tools/stage/stack.sh build <label>)"
[ -f "$SRC/apps/frontend-next/dist/index.html" ] || die "the web app of $SRC is not built (tools/stage/stack.sh build <label>)"
[ -f "$SRC/apps/models/platform_models/server/app.py" ] || die "no Python app in $SRC/apps/models"
[ -d "$LAB_SRC/demandlab" ] || die "no staged library at $LAB_SRC"
[ "$(readlink -f "$LAB_SRC/data")" = "$(readlink -f "$PLATFORM/data")" ] || die "$LAB_SRC/data does not point at ~/platform/data"

DST=$DEMO_RELEASES/$LABEL
LABDIR=$PLATFORM/releases/demo-$LABEL-lab
if [ -e "$DST" ] || [ -e "$LABDIR" ]; then
  [ "$FORCE" = 1 ] || die "$DST (or $LABDIR) exists; use another label or --force"
  [ "$(readlink -f "$DEMO_CURRENT" 2>/dev/null)" = "$(readlink -f "$DST")" ] && die "$DST is the ACTIVE demo release; freeze under a new label instead"
  local_old=$DEMO/attic/$LABEL.$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$local_old"
  [ -e "$DST" ] && { chmod -R u+w "$DST"; mv "$DST" "$local_old/release"; }
  [ -e "$LABDIR" ] && { chmod -R u+w "$LABDIR"; mv "$LABDIR" "$local_old/lab"; }
  log "the previous $LABEL was moved to $local_old"
fi
mkdir -p "$DEMO_RELEASES" "$DEMO_LOGS"
T0=$(date +%s)
TMPD=$DST.partial
rm -rf "$TMPD"; mkdir -p "$TMPD/api" "$TMPD/web" "$TMPD/models"

# 1. api: dist + manifests + production node_modules
rsync -a "$SRC/apps/backend/dist/" "$TMPD/api/dist/"
cp -a "$SRC/apps/backend/package.json" "$SRC/apps/backend/package-lock.json" "$TMPD/api/"
cp -a "$HERE/demo-main.js" "$TMPD/api/demo-main.js"
cp -a "$HERE/test-user.js" "$TMPD/api/test-user.js"
log "freeze: npm ci --omit=dev in $TMPD/api (offline-first from the npm cache)"
( cd "$TMPD/api" && VIN_PLATFORM_ROLE=batch nice -n 10 npm ci --omit=dev --prefer-offline --no-audit --no-fund --loglevel=error ) > "$DEMO_LOGS/freeze-$LABEL-npm.log" 2>&1 \
  || { tail -20 "$DEMO_LOGS/freeze-$LABEL-npm.log"; rm -rf "$TMPD"; die "npm ci --omit=dev failed (log $DEMO_LOGS/freeze-$LABEL-npm.log)"; }
# the modules the demo entry and the test helper need at run time
( cd "$TMPD/api" && node -e 'for (const m of ["@nestjs/core","@nestjs/config","pg","bcryptjs"]) require.resolve(m)' ) || { rm -rf "$TMPD"; die "a runtime module is missing after npm ci --omit=dev"; }
[ -f "$TMPD/api/dist/gateway/gateway.routes.json" ] && cp -a "$TMPD/api/dist/gateway/gateway.routes.json" "$TMPD/routes.base.json"

# 2. web, and the chat app when the stage release built one
rsync -a "$SRC/apps/frontend-next/dist/" "$TMPD/web/"
CHAT=""
if [ -f "$SRC/apps/assistant-web/dist/index.html" ]; then mkdir -p "$TMPD/chat"; rsync -a "$SRC/apps/assistant-web/dist/" "$TMPD/chat/"; CHAT=chat; fi
# 3. models (source only; no caches, no tests data)
rsync -a --exclude=__pycache__ --exclude='*.pyc' --exclude=.pytest_cache "$SRC/apps/models/" "$TMPD/models/"
# the database bootstrap (roles.sql, schemas.sql, deactivate-dev-users.sql) that refresh-from-live.sh applies before the migrations
[ -f "$SRC/deploy/db/bootstrap/schemas.sql" ] || { rm -rf "$TMPD"; die "no deploy/db/bootstrap in $SRC"; }
rsync -a "$SRC/deploy/db/bootstrap/" "$TMPD/bootstrap/"
# 4. the staged library copy (under ~/platform/releases, see above); data/ stays a symlink to ~/platform/data
mkdir -p "$LABDIR"
rsync -a --exclude=__pycache__ --exclude='*.pyc' "$LAB_SRC/" "$LABDIR/backend/"
[ -L "$LABDIR/backend/data" ] || { rm -rf "$TMPD"; die "the library copy lost its data symlink"; }
ln -sfn "$LABDIR/backend" "$TMPD/lab"

# 5. provenance + file list, then read-only
{
  echo "label=$LABEL"
  echo "frozen_utc=$(date -u +%FT%TZ)"
  echo "from=$SRC"
  echo "from_release_info=$(tr '\n' ' ' < "$SRC/.release-info" 2>/dev/null)"
  echo "lab_from=$LAB_SRC"
  echo "venv_models=$VENV_MODELS pip-freeze-sha256=$("$VENV_MODELS/bin/python" -m pip freeze 2>/dev/null | sha256sum | cut -c1-16)"
  echo "node=$(node --version)"
} > "$TMPD/RELEASE.txt"
( cd "$TMPD" && find api/dist web $CHAT models -type f -print0 | sort -z | xargs -0 sha256sum ) > "$TMPD/FILES.sha256"
( cd "$LABDIR/backend" && find demandlab -type f -print0 | sort -z | xargs -0 sha256sum ) > "$TMPD/LAB.sha256"
mv "$TMPD" "$DST"
chmod -R a-w "$DST/api/dist" "$DST/web" ${CHAT:+"$DST/chat"} "$DST/models" "$DST/bootstrap" "$LABDIR/backend/demandlab"
chmod a-w "$DST/RELEASE.txt" "$DST/FILES.sha256" "$DST/LAB.sha256"
log "freeze: $DST ready in $(( $(date +%s) - T0 )) s ($(du -sh "$DST" | cut -f1), api node_modules $(du -sh "$DST/api/node_modules" | cut -f1); web $(find "$DST/web" -type f | wc -l) files; chat ${CHAT:-none})"

if [ "$ACTIVATE" = 1 ]; then
  ln -sfn "releases/$LABEL" "$DEMO/.current.new" && mv -T "$DEMO/.current.new" "$DEMO_CURRENT" || die "activate failed"
  log "freeze: ~/platform/demo/current -> releases/$LABEL (restart the demo to run it: tools/demo/supervisor.sh restart)"
fi
echo "frozen: $DST$( [ "$ACTIVATE" = 1 ] && echo ' (active)')"
