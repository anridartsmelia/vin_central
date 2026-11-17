#!/usr/bin/env bash
# Writes one line to backup.log. Used only by `cron-install.sh --selftest` to prove that cron really fires.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=heartbeat
. "$HERE/lib.sh"
init_root "$BACKUP_ROOT"
log "OK cron-fired token=${1:-none}"
