#!/usr/bin/env bash
# tools/ci/P0.5.sh - edge-guard acceptance test on the spare stage ports 3178-3181 and 3189 (HOST ONLY). Never a live port.
exec bash "$HOME/platform/tools/edge-guard/run-test.sh"
