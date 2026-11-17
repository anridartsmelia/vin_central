#!/usr/bin/env bash
# Host-only. Runs the edge-guard acceptance test on spare stage ports (3179-3181, 3189), never on a live port.
#   setsid nohup tools/edge-guard/run-test.sh > ~/platform/logs/edge-guard-test.log 2>&1 < /dev/null &
# The test password is random (openssl rand redirected straight into a 0600 file), is never printed, and the file is removed afterwards.
set -u
export PATH="$HOME/envs/apps/bin:$PATH"
here="$(cd "$(dirname "$0")" && pwd)"
umask 077
pwf="$(mktemp "${TMPDIR:-/tmp}/eg-pw.XXXXXX")"
trap 'rm -f "$pwf"' EXIT
openssl rand -base64 24 > "$pwf"; chmod 600 "$pwf"
EG_TEST_PASSWORD_FILE="$pwf" node "$here/test.js"
rc=$?
echo "exit=$rc"
exit "$rc"
