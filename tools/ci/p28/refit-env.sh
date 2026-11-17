#!/usr/bin/env bash
# tools/ci/p28/refit-env.sh create|drop - the SCRATCH library and data root of the P2.8 refit test. RUNS ON THE GPU HOST ONLY.
#
# The warm job must REFIT the champion fits when their fit key no longer matches the files (the library's source hash is part of the key). To test that without touching a
# real fit, the test runs on a copy:
#   ~/platform/releases/p28lab/lab/backend      cp -a of the staged lab copy of P1.4, with ONE comment line appended to demandlab/price_approaches.py (a module hashed into every
#                                               fit key), so every key differs from the files on disk. The library is otherwise byte-identical (the numbers must not move).
#                                               Its data link points at the scratch data root below.
#   ~/platform/data/scratch-p28/refit-root      cp -a of the directories the serving set names (derived, vincentral with its 60 fits, reference, snapshots). It lies UNDER the stage
#                                               data root, so the startup assert and the worker data-root check accept it; the refit writes its new pickles THERE, never into the
#                                               registered tree.
# `drop` removes both (only these two paths).
SCRIPT=p28-refit-env
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
SRCLAB=${P28_SRC_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
LABDIR=$P/releases/p28lab/lab
LAB=$LABDIR/backend
ROOT=$P/data/scratch-p28/refit-root

case "${1:-}" in
  create)
    [ -d "$SRCLAB/demandlab" ] || die "no staged lab copy at $SRCLAB"
    [ ! -e "$LAB" ] || die "$LAB exists (drop first)"
    mkdir -p "$LAB" "$ROOT"
    cp -a "$SRCLAB/demandlab" "$LAB/demandlab" || die "copy of the library failed"
    cp -a "$SRCLAB/pyproject.toml" "$LAB/pyproject.toml" 2>/dev/null
    find "$LAB" -depth -name __pycache__ -type d -exec rm -rf {} + 2>/dev/null
    printf '\n# p28 refit test: this comment changes the source hash of every fit key (the library is otherwise identical)\n' >> "$LAB/demandlab/price_approaches.py"
    for d in derived/2026-10-11T09-07Z vincentral/2026-10-19T00-56Z; do
      mkdir -p "$ROOT/$(dirname "$d")"
      cp -a "$P/data/$d" "$ROOT/$d" || die "copy of $d failed"
    done
    cp -a "$P/data/reference" "$ROOT/reference" || die "copy of reference failed"
    mkdir -p "$ROOT/snapshots" && cp -a "$P/data/snapshots/2026-10-11T09-07Z" "$ROOT/snapshots/" || die "copy of snapshots failed"
    ln -sfn "$ROOT" "$LAB/data"
    assert_stage_data "$LAB/data" || die "the scratch data link does not resolve under the stage data root"
    [ "$(realpath "$LAB/data")" = "$(realpath "$ROOT")" ] || die "data link mismatch"
    ( cd "$LAB" && find demandlab -type f -name '*.py' | LC_ALL=C sort | xargs sha256sum ) > "$LABDIR/SOURCE.sha256"
    n=$(diff -rq "$SRCLAB/demandlab" "$LAB/demandlab" 2>&1 | grep -v __pycache__ | wc -l)
    echo "scratch lab $LAB (library copy; $n file differs from the staged copy: price_approaches.py), data $ROOT ($(du -sh "$ROOT" | cut -f1))"
    ;;
  drop)
    case "$(realpath -m "$LABDIR")" in "$P/releases/p28lab/lab") rm -rf "$LABDIR" "$P/releases/p28lab";; *) die "refusing to remove $LABDIR";; esac
    case "$(realpath -m "$ROOT")" in "$P/data/scratch-p28/refit-root") rm -rf "$ROOT";; *) die "refusing to remove $ROOT";; esac
    echo "scratch lab and data removed"
    ;;
  *) sed -n '2,15p' "$0"; exit 2;;
esac
