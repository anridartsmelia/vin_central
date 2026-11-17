#!/usr/bin/env bash
# tools/ci/p22/models-ctl.sh - the launcher interface P2.1's stage-e2e expects (`APP_SH stop`), for the integrated stack: the Python app is a component
# of tools/stage/stack.sh. HOST ONLY.   models-ctl.sh stop | start | status
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STACK=${STACK_SH:-$HERE/../../stage/stack.sh}
case "${1:-}" in
  stop) exec bash "$STACK" stop --only models;;
  start) STACK_QUIET=1 exec bash "$STACK" start --only models;;
  status) exec bash "$STACK" status;;
  *) echo "usage: models-ctl.sh stop|start|status" >&2; exit 2;;
esac
