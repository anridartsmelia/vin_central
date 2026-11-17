#!/usr/bin/env bash
# tools/ci/P0.3-P0.2.sh - P0.3 + P0.2 scratch verification (HOST ONLY): the prepared Nest build against a throwaway Postgres on :5433.
# Needs :5433 and ports 3195-3198 free (the monthly restore test uses :5433 too: never run both at once; `ci-host.sh all` is sequential).
exec bash "$HOME/platform/tools/hygiene/scratch-api-test.sh"
