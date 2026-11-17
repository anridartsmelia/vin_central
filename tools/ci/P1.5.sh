#!/usr/bin/env bash
# tools/ci/P1.5.sh - contracts check (HOST ONLY) on the staged release, with the captured baseline.
# The release is ~/platform/releases/p15/platform (tools/sync-stage.sh --label p15), like every other package of Phase 1; P15_RELEASE
# overrides it. It used to read current-stage/platform, which is whatever release was last activated (p0a, from before the contracts
# were edited), so the check could be green about files nobody was editing (Phase 1 review fix). current-stage is only the fallback.
P=$HOME/platform; V=$P/scratch/venv-contracts/bin/python
R=${P15_RELEASE:-$P/releases/p15/platform}
[ -f "$R/docs/contracts/check/validate.py" ] || R=$P/current-stage/platform
[ -f "$R/docs/contracts/check/validate.py" ] || { echo "no staged release with docs/contracts (laptop: tools/sync-stage.sh --label p15)"; exit 2; }
echo "contracts checked in $R ($(cat "$R/.release-info" 2>/dev/null | cut -c1-100))"
KA=$P/scratch/p15-inputs/ka-terms-review.md; [ -f "$KA" ] || KA=
cd "$R" && nice -n 10 "$V" docs/contracts/check/validate.py --baseline "$P/baseline" ${KA:+--ka-review "$KA"}
