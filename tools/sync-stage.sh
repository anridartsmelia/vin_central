#!/bin/bash
# tools/sync-stage.sh - the only way code reaches the GPU host. It writes ONLY under ~/platform/releases/<label>/ (or, with --tools,
# under ~/platform/tools/) and REFUSES every live path. Runs on the laptop; it only uses ssh and rsync. Bash 3.2 compatible (macOS).
# The host is VIN_HOST (user@address), from the environment or from tools/host.env (git-ignored; copy tools/host.env.example).
#
#   tools/sync-stage.sh [--label NAME] [--what platform|lab|oracle] [--src DIR] [--dry-run] [--activate]
#       rsync the repository to ~/platform/releases/<NAME>/<what>/   (NAME defaults to a UTC stamp; platform = this repository)
#   tools/sync-stage.sh --tools [PATH...] [--dry-run]
#       copy laptop tools (paths relative to tools/, default: stage ci-host.sh sync-stage.sh) into ~/platform/tools/ (no --delete)
#   tools/sync-stage.sh --dest HOSTPATH --dry-run
#       explicitly name the destination; it must pass the same checks (this is how the refusal is tested)
#   --activate   after a real release sync, point ~/platform/current-stage at the release (atomic symlink swap)
#
# Refused (exit 3): any destination that resolves (realpath -m on the HOST, so symlinks and .. are followed) into
#   ~/VIN-Intelligence-Platform-Docs, ~/vin-demand-lab, ~/vin-oracle, ~/pgdata, ~/backups*, ~/logs, ~/platform/{env,data,pg-stage,baseline}
#   or anywhere that is not under ~/platform/releases/<label>/ (or ~/platform/tools/ with --tools).
# Never synced: .env*, .pw-profile*, data directories, node_modules, .git, venvs, storage, keys, dumps (see EXCL below).
# Nothing is committed, reverted or changed on the laptop.
set -u
SSHO="ssh -o BatchMode=yes -o ConnectTimeout=10"
REPO=$(cd "$(dirname "$0")/.." && pwd)
[ -n "${VIN_HOST:-}" ] || { [ -f "$REPO/tools/host.env" ] && VIN_HOST=$(sed -n 's/^VIN_HOST=//p' "$REPO/tools/host.env" | tail -1); }
[ -n "${VIN_HOST:-}" ] || { echo "sync-stage: set VIN_HOST=user@host, or put it in tools/host.env (see tools/host.env.example)" >&2; exit 2; }
H=$VIN_HOST

LABEL=""; WHAT=platform; SRC=""; DRY=0; DEST=""; TOOLS=0; ACTIVATE=0; TOOLPATHS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --label) LABEL=${2:-}; shift 2;;
    --what) WHAT=${2:-}; shift 2;;
    --src) SRC=${2:-}; shift 2;;
    --dry-run|-n) DRY=1; shift;;
    --dest) DEST=${2:-}; shift 2;;
    --activate) ACTIVATE=1; shift;;
    --tools) TOOLS=1; shift
      while [ $# -gt 0 ]; do case "$1" in --*) break;; *) TOOLPATHS="$TOOLPATHS $1"; shift;; esac; done;;
    -h|--help) sed -n '2,19p' "$0"; exit 0;;
    *) echo "sync-stage: unknown argument $1" >&2; exit 2;;
  esac
done

refuse() { echo "sync-stage: REFUSED: $1" >&2; exit 3; }
die() { echo "sync-stage: $1" >&2; exit 2; }
# the host's home directory, as the host reports it
HH=$($SSHO "$H" 'printf %s "$HOME"' 2>/dev/null) || die "cannot reach $H (VPN down?)"
case "$HH" in /?*) :;; *) die "the host reported no usable home directory";; esac

# ---- destination ------------------------------------------------------------------------------------------------
if [ "$TOOLS" = 1 ]; then
  [ -n "$TOOLPATHS" ] || TOOLPATHS=" stage ci-host.sh sync-stage.sh"
  DEFAULT_DEST="$HH/platform/tools"
  ALLOW_PREFIX="$HH/platform/tools"
else
  [ -n "$LABEL" ] || LABEL=$(date -u +%Y%m%dT%H%M%SZ)
  echo "$LABEL" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' || die "bad label '$LABEL' (letters, digits, . _ - ; at most 64)"
  case "$WHAT" in platform|lab|oracle) :;; *) die "--what must be platform, lab or oracle";; esac
  DEFAULT_DEST="$HH/platform/releases/$LABEL/$WHAT"
  ALLOW_PREFIX="$HH/platform/releases"
fi
[ -n "$DEST" ] || DEST=$DEFAULT_DEST

# translate ~ and $HOME (host home) textually; require an absolute path
case "$DEST" in
  "~") DEST=$HH;;
  "~/"*) DEST="$HH/${DEST#\~/}";;
  '$HOME') DEST=$HH;;
  '$HOME/'*) DEST="$HH/${DEST#\$HOME/}";;
esac
case "$DEST" in /*) :;; *) die "destination must be an absolute host path or start with ~/ (got '$DEST')";; esac
case "$DEST" in *[\'\"\`\$\;\&\|\ \<\>\(\)\\]*) die "destination contains a character that is not allowed in a path here";; esac

DENY="$HH $HH/VIN-Intelligence-Platform-Docs $HH/vin-demand-lab $HH/vin-oracle $HH/pgdata $HH/backups $HH/backups-copy2 $HH/logs $HH/scraper-profiles $HH/platform/env $HH/platform/data $HH/platform/pg-stage $HH/platform/baseline $HH/platform/run $HH/platform/rollback $HH/platform/cron.d"

# lexical check first (works even when ssh is down), then the real path as the HOST resolves it
lexical="$DEST"
REAL=$($SSHO "$H" "realpath -m -- '$DEST'" 2>/dev/null) || die "cannot reach the host to resolve $DEST (VPN down?)"
[ -n "$REAL" ] || die "the host could not resolve $DEST"
for cand in "$lexical" "$REAL"; do
  c="$cand/"
  for d in $DENY; do
    case "$d" in
      "$HH") [ "$cand" = "$HH" ] || [ "$cand" = "/" ] && refuse "$cand is the home directory itself";;
      *) case "$c" in "$d"/*) refuse "$DEST resolves to $cand, which is inside the protected path $d (a live or platform-internal path)";; esac;;
    esac
  done
done
case "$REAL/" in
  "$ALLOW_PREFIX"/*) :;;
  *) refuse "$DEST resolves to $REAL, which is not under $ALLOW_PREFIX/";;
esac
if [ "$TOOLS" = 0 ]; then
  rest=${REAL#$ALLOW_PREFIX/}
  [ -n "$rest" ] && [ "$rest" != "$REAL" ] || refuse "$REAL is not inside a release directory"
fi

# ---- what to send -----------------------------------------------------------------------------------------------
EXCL="--exclude='.env*' --exclude='.pw-profile*' --exclude=node_modules --exclude=.git --exclude=.venv --exclude=venv --exclude=__pycache__ \
 --exclude='*.pyc' --exclude='*.tsbuildinfo' --exclude=.DS_Store --exclude='*.pem' --exclude='*.key' --exclude='*.dump' \
 --exclude='/apps/*/data/' --exclude=/apps/backend/storage/ --exclude=/data/ --exclude=/sandbox/ --exclude=/.claude/ --exclude=/graphify-out/ \
 --exclude=dist/ --exclude=/backend/data/ --exclude=/backend/checkpoints/ --exclude=/tools/host.env"
# shellcheck disable=SC2086
RS_BASE="rsync -az -e '$SSHO' $EXCL"
OPT=""; [ "$DRY" = 1 ] && OPT="-n --itemize-changes --stats"

if [ "$TOOLS" = 1 ]; then
  cd "$REPO/tools" || die "no tools directory"
  for p in $TOOLPATHS; do
    case "$p" in /*|*..*) die "tool path '$p' must be relative to tools/ and contain no ..";; esac
    [ -e "$p" ] || die "no such tool path: tools/$p"
  done
  echo "sync-stage: tools -> $H:$REAL/  ($(echo $TOOLPATHS | tr ' ' ','))$( [ "$DRY" = 1 ] && echo '  [DRY RUN]')"
  # shellcheck disable=SC2086
  eval "$RS_BASE $OPT -R $TOOLPATHS '$H:$REAL/'"
  exit $?
fi

case "$WHAT" in
  platform) [ -n "$SRC" ] || SRC=$REPO;;
  lab)    [ -n "$SRC" ] || SRC=${VIN_LAB_SRC:-$HOME/Desktop/vin-demand-lab}
          echo "sync-stage: NOTE: the staged library copy the platform runs is taken from the host's live mirror, not from the laptop" >&2;;
  oracle) [ -n "$SRC" ] || SRC=${VIN_ORACLE_SRC:-$HOME/Desktop/vin-oracle};;
esac
[ -d "$SRC" ] || die "source $SRC not found"
echo "sync-stage: $SRC/ -> $H:$REAL/  (release $LABEL, $WHAT)$( [ "$DRY" = 1 ] && echo '  [DRY RUN]')"
if [ "$DRY" = 0 ]; then $SSHO "$H" "mkdir -p '$REAL'" || die "cannot create $REAL"; fi
# --delete keeps the release an exact copy of the source; excluded paths (node_modules, dist built on the host) are NOT deleted.
eval "$RS_BASE $OPT --delete '$SRC/' '$H:$REAL/'" || die "rsync failed"
if [ "$DRY" = 0 ]; then
  info="release=$LABEL what=$WHAT synced_utc=$(date -u +%FT%TZ) laptop_git=$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo none)"
  $SSHO "$H" "printf '%s\n' '$info' > '$REAL/.release-info'"
  if [ "$ACTIVATE" = 1 ]; then
    $SSHO "$H" "cd $HH/platform && ln -sfn 'releases/$LABEL' .current-stage.new && mv -T .current-stage.new current-stage && readlink current-stage" || die "activate failed"
  fi
  echo "sync-stage: done: $REAL"
fi
