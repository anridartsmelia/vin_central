#!/usr/bin/env bash
# tools/ci/P0.6.sh - the part of P0.6 that needs no laptop input (HOST ONLY): the DevOps-owned checksum check (plan rule 14) against the
# staged release tree, and, read only, the same manifest against the live mirror (which has no manifest of its own). The git-ignore and
# commit-plan checks need files captured on the laptop (tools/p06/verify-p06.sh VC_TREE GITIGNORE STATUS_DIR) and stay a manual step.
P=$HOME/platform; R=$P/current-stage/platform; rc=0
[ -f "$R/deploy/devops-owned.sha256" ] || { echo "no staged release with deploy/devops-owned.sha256 (tools/sync-stage.sh --what platform --activate)"; exit 2; }
c="$R/tools/hygiene/check-devops-owned.sh"
echo "== devops-owned check on the staged release $R"; bash "$c" "$R" 2>&1 | tail -3 | sed 's/^/   /'; [ "${PIPESTATUS[0]}" = 0 ] || rc=1
L=$HOME/VIN-Intelligence-Platform-Docs
echo "== the same checksums against the live mirror $L (read only)"
( cd "$L" && sha256sum -c --quiet "$R/deploy/devops-owned.sha256" ) 2>&1 | sed 's/^/   /'; [ "${PIPESTATUS[0]}" = 0 ] && echo "   ok: all DevOps-owned files in the live mirror match the manifest" || { echo "   FAIL: the live mirror differs from the manifest"; rc=1; }
exit $rc
