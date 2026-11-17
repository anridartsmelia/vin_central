#!/usr/bin/env bash
# tools/ci/P1.4.sh - the P1.4 verification (HOST ONLY), run through `tools/ci-host.sh P1.4` (log and exit file in ~/platform/logs/ci).
# ci-host.sh looks packages up by name, so this thin entry sits beside tools/ci/models.sh, which holds everything:
#   venv from the lock, staged lab copy, pip freeze vs live, fit-key module hashes vs the live mirror, the startup assert (pass and five
#   refusals), golden numbers and baseline parity, the 18 demand-lab and 3 Oracle test files, live-untouched before and after.
# A full run takes several minutes (the estimate and auction tests fit or load models); it runs at nice 10 on cores 8-39.
exec bash "$(dirname "${BASH_SOURCE[0]}")/models.sh" verify
