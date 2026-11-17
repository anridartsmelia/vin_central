#!/usr/bin/env bash
# tools/stage/verify-p04.sh - the P0.4 verification, run on the host by tools/ci-host.sh P0.4 (or directly). Read-mostly:
# it starts nothing that is not already up, except the dummy processes of memguard-test.sh. Exit 0 = green.
# The one P0.4 check that cannot run on the host is "sync-stage.sh --dry-run against a live path is refused": sync-stage.sh runs on
# the laptop (ssh and rsync); its transcript is in ~/platform/rollback/P0.4.md.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=verify-p04
STAGE_ECHO=0
. "$HERE/lib.sh"
rc=0
chk() { # description, then a command; prints ok/FAIL
  local d=$1; shift
  if "$@" >/dev/null 2>&1; then echo "ok:   $d"; else echo "FAIL: $d"; rc=1; fi
}

echo "== 1 status: nothing bound on the stage application ports (3101 3102 8199 3201 8299)"
if [ -e "$RUN/stack.want" ]; then
  # P2.2 integration: tools/stage/up.sh now starts the application stack. This P0.4 check is about the SCAFFOLD with the stack down.
  echo "skip: the application stack is up ($RUN/stack.want); the 'nothing bound' checks need tools/stage/down.sh first (the scaffold checks below still run)"
else
  "$HERE/status.sh" --expect-down > "$RUN/p04-status.txt" 2>&1; s=$?
  sed -n '/== stage ports/,/== live ports/p' "$RUN/p04-status.txt" | sed '$d'
  [ "$s" = 0 ] && echo "ok:   status.sh --expect-down exit 0" || { echo "FAIL: status.sh --expect-down exit $s"; rc=1; }
  chk "3101 not bound" bash -c "! ss -Hltn | awk '{print \$4}' | grep -Eq '[:.]3101\$'"
  chk "8199 not bound" bash -c "! ss -Hltn | awk '{print \$4}' | grep -Eq '[:.]8199\$'"
fi

echo "== 2 port guard (ss first; live ports refused unless CUTOVER=1; a bound port is never taken)"
chk "guard refuses live port 3001 (bound)"           bash -c ". '$HERE/lib.sh'; ! port_guard 3001"
chk "guard refuses live port 8099 (bound)"           bash -c ". '$HERE/lib.sh'; ! port_guard 8099"
chk "guard refuses live port 5432 (bound)"           bash -c ". '$HERE/lib.sh'; ! port_guard 5432"
chk "guard still refuses 3001 with CUTOVER=1 (it is bound)" bash -c ". '$HERE/lib.sh'; ! CUTOVER=1 port_guard 3001"
chk "guard refuses live port 5180 (bound)"           bash -c ". '$HERE/lib.sh'; ! port_guard 5180"
chk "a FREE port declared live is refused without CUTOVER" bash -c ". '$HERE/lib.sh'; LIVE_PORTS='39999'; ! port_guard 39999"
chk "a FREE port declared live is allowed with CUTOVER=1"  bash -c ". '$HERE/lib.sh'; LIVE_PORTS='39999'; CUTOVER=1 port_guard 39999"
if [ ! -e "$RUN/stack.want" ]; then
  chk "guard allows free stage port 3101"              bash -c ". '$HERE/lib.sh'; port_guard 3101"
  chk "guard allows free stage port 8199"              bash -c ". '$HERE/lib.sh'; port_guard 8199"
else
  chk "guard refuses the stage port 3101 while the stack holds it (a stranger may not take it)" bash -c ". '$HERE/lib.sh'; ! port_guard 3101"
fi
chk "guard allows the stage cluster's own port with its pidfile" bash -c ". '$HERE/lib.sh'; port_guard 5434 '$PG_DIR/postmaster.pid'"
chk "guard refuses the stage port 5434 for a stranger (no pidfile)" bash -c ". '$HERE/lib.sh'; ! port_guard 5434"
chk "live path ~/vin-demand-lab is recognised as live" bash -c ". '$HERE/lib.sh'; path_in_live \$HOME/vin-demand-lab/backend/data"
chk "live path via .. is recognised as live"          bash -c ". '$HERE/lib.sh'; path_in_live \$HOME/platform/../vin-oracle/x"
chk "the stage data root is not live"                 bash -c ". '$HERE/lib.sh'; ! path_in_live \$HOME/platform/data"

echo "== 3 stage database (cluster :5434, database vin_central_stage)"
"$HERE/pg-stage.sh" verify > "$RUN/p04-pgverify.txt" 2>&1 || rc=1
cat "$RUN/p04-pgverify.txt"
echo "stage listeners: $(ss -Hltn | awk '{print $4}' | grep -E "[:.]5434\$" | tr '\n' ' ')"
chk "stage cluster listens on 127.0.0.1 only" bash -c "ss -Hltn | awk '{print \$4}' | grep -E '[:.]5434\$' | grep -vq '^127.0.0.1:'; test \$? -eq 1"

echo "== 4 stage data root"
"$HERE/data-stage.sh" verify || rc=1

echo "== 5 supervisord (own venv, empty program set, no port)"
"$HERE/supervisor.sh" status
chk "supervisord running" pidfile_alive "$RUN/supervisord.pid"
chk "supervisord has no program (empty status)" bash -c "[ -z \"\$($PLATFORM/venv-tools/bin/supervisorctl -c $PLATFORM/supervisor/supervisord.conf status 2>&1 | grep -v '^\$')\" ]"
chk "no program section in the supervisor config" bash -c "! grep -rq '^\[program:' $PLATFORM/supervisor/supervisord.conf $PLATFORM/supervisor/conf.d/"
chk "supervisord binds no TCP port" bash -c "! ss -Hltnp | grep -q \"pid=\$(cat $RUN/supervisord.pid),\""
chk "supervisord carries the role marker VIN_PLATFORM_ROLE=supervisor" grep -qaz 'VIN_PLATFORM_ROLE=supervisor' "/proc/$(cat "$RUN/supervisord.pid" 2>/dev/null || echo 0)/environ"
chk "venv-tools is separate from the live venv" bash -c "[ \"\$(realpath $PLATFORM/venv-tools)\" != \"\$(realpath $HOME/vin-demand-lab/backend/.venv)\" ]"

echo "== 6 memory guard test (dummy stage processes, fake MemAvailable)"
"$HERE/memguard-test.sh" || rc=1
chk "memguard daemon running" pidfile_alive "$RUN/memguard.pid"

echo "== 7 cgroup memory cap test (systemd-run --user --scope -p MemoryMax=...)"
if [ -f "$RUN/cgroup-test.result" ]; then echo "recorded result: $(cat "$RUN/cgroup-test.result")"; else echo "FAIL: cgroup-test.sh has not been run"; rc=1; fi

echo "== 8 live untouched"
"$HERE/live-untouched.sh" || rc=1

echo "== 9 directories and modes"
for d in env run logs data locks rollback; do [ -d "$PLATFORM/$d" ] && echo "ok:   ~/platform/$d exists ($(stat -c %a "$PLATFORM/$d"))" || { echo "FAIL: ~/platform/$d missing"; rc=1; }; done
chk "env directory is mode 700" test "$(stat -c %a "$ENVDIR")" = 700
chk "pg-stage directory is mode 700" test "$(stat -c %a "$PG_DIR")" = 700
chk "pg socket directory is mode 700" test "$(stat -c %a "$PG_SOCK")" = 700

echo "== 10 disk and RSS (recorded)"
rss_of() { ps -o rss= -p "$1" 2>/dev/null | awk '{s+=$1} END{printf "%.0f", s/1024}'; }
pm=$(head -1 "$PG_DIR/postmaster.pid" 2>/dev/null || echo 0)
stage_pg_pids="$pm $(pgrep -P "$pm" | tr '\n' ' ')"
pss=0; for p in $stage_pg_pids; do v=$(awk '/^Pss:/{s+=$2} END{print s+0}' "/proc/$p/smaps_rollup" 2>/dev/null); pss=$((pss + ${v:-0})); done
echo "stage postgres: $(echo $stage_pg_pids | wc -w) processes, PSS sum $((pss / 1024)) MB (RSS sum overstates shared buffers: $(rss_of "$(echo $stage_pg_pids | tr ' ' ',')") MB); shared_buffers 384 MB, max_connections 60"
echo "supervisord: RSS $(rss_of "$(cat "$RUN/supervisord.pid" 2>/dev/null)") MB   memguard: RSS $(rss_of "$(cat "$RUN/memguard.pid" 2>/dev/null)") MB"
echo "live (context): Lab API :8099 RSS $(rss_of "$(port_pids 8099 | head -1)") MB, Oracle :8110 RSS $(rss_of "$(port_pids 8110 | head -1)") MB, Nest :3001 RSS $(rss_of "$(port_pids 3001 | head -1)") MB"
echo "MemAvailable $(mem_avail_mb) MB; disk free $(df -Pk "$HOME" | awk 'NR==2{printf "%.0f GB", $4/1048576}')"
echo "disk: pg-stage $(du -sh "$PG_DIR" | cut -f1), data $(du -sh "$STAGE_DATA" | cut -f1), venv-tools $(du -sh "$PLATFORM/venv-tools" | cut -f1), database vin_central_stage $("$HERE/pg-stage.sh" psql -d "$STAGE_DB" -Atc 'select pg_size_pretty(pg_database_size(current_database()))' 2>/dev/null)"

echo "== result: rc=$rc"
exit $rc
