#!/bin/bash
# tools/hygiene/scratch-api-test.sh (verification; runs ON THE GPU HOST ONLY)
#
# Proves the prepared Nest build (~/platform/scratch/api-build) does what P0.3 and P0.2 promise, against a THROWAWAY
# Postgres cluster, without touching anything live:
#   - a restored copy of the latest dump (real users, real hashes) in a scratch cluster on 127.0.0.1:5433 (scram, 0700 dir)
#   - the built API on spare ports 3197 and 3198, started with a clean environment, scheduler OFF, no paid-API keys,
#     a throwaway JWT secret and worker token generated here with openssl rand (never printed, never stored)
# It checks: boot refuses without JWT_SECRET and with the old default; HOST binding (127.0.0.1 only, default unchanged);
# the Vite proxy target "localhost" still reaches a 127.0.0.1-only listener; login works for a user it creates in the scratch
# copy; the old committed dev login works BEFORE tools/hygiene/deactivate-dev-users.sql and fails AFTER it, and an open
# session is cut; the timing-safe worker token compare; presenter-logins.js (dry run, apply, rollback); the
# seed-dev-users.js guards. It then stops everything it started and deletes ITS OWN scratch directory.
#
#   ssh $VIN_HOST 'bash ~/platform/tools/hygiene/scratch-api-test.sh' > ~/platform/logs/p03-scratch-test.log
#
# No value is printed: only HTTP codes, modes, counts and PASS/FAIL lines.
set -u
[ "$(uname -s)" = Linux ] || { echo "refusing: run on the GPU host" >&2; exit 2; }
umask 077
export PATH="$HOME/envs/apps/bin:/usr/local/bin:/usr/bin:/bin"
BUILD=${BUILD:-$HOME/platform/scratch/api-build}
TOOLS=${TOOLS:-$HOME/platform/tools}
ROOT=$HOME/platform/scratch/p03-test
PGPORT_S=5433; API_A=3198; API_B=3197
LIVE_SEED=$HOME/VIN-Intelligence-Platform-Docs/apps/backend/scripts/seed-dev-users.js   # read only, for the OLD password
# After the window the live mirror holds the patched seed script (no password in it). The window runbook saves the original as
# ~/platform/rollback/p02-<stamp>/seed-dev-users.js.orig; use the first file that still holds the constant.
for c in "$LIVE_SEED" $(ls -1t "$HOME"/platform/rollback/p02-*/seed-dev-users.js.orig 2>/dev/null); do
  grep -q "^const PASSWORD = " "$c" 2>/dev/null && { LIVE_SEED=$c; break; }
done
pass=0; fail=0
ok()  { pass=$((pass+1)); echo "PASS  $*"; }
bad() { fail=$((fail+1)); echo "FAIL  $*"; }
check() { local name=$1; shift; if "$@"; then ok "$name"; else bad "$name"; fi; }

[ -f "$BUILD/dist/main.js" ] || { echo "no build at $BUILD/dist (run npx nest build there first)"; exit 2; }
[ -e "$BUILD/.env" ] && { echo "refusing: $BUILD/.env exists (the scratch run must not read any env file)"; exit 2; }
ss -ltn | grep -qE "[:.]($PGPORT_S|$API_A|$API_B) " && { echo "a scratch port is already in use; not continuing"; exit 2; }
[ -e "$ROOT" ] && { echo "$ROOT exists from an earlier run; remove it first (it is scratch)"; exit 2; }
mkdir -m 700 -p "$ROOT" "$ROOT/sock" "$ROOT/fakehome"

PIDS=()
cleanup() {
  for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done
  sleep 1
  pg_ctl -D "$ROOT/pg" -m immediate -w -t 30 stop >/dev/null 2>&1
  # Only our own scratch directory, and only if it is where we made it.
  case $ROOT in "$HOME"/platform/scratch/p03-test) rm -rf "$ROOT" ;; esac
  rm -rf "$BUILD/storage"
  echo "cleanup done: scratch cluster stopped and $ROOT removed"
}
trap cleanup EXIT

# ---- throwaway secrets: generated here, kept only in shell variables / this run's private files -------------------------
SCR_PW=$(openssl rand -hex 16); JWT=$(openssl rand -hex 48); WTOK=$(openssl rand -hex 32)
TEST_EMAIL="scratch.test@stage.invalid"; TEST_PW=$(openssl rand -base64 18 | tr '+/' '-_' | tr -d '=')
DBURL="postgres://vin:${SCR_PW}@127.0.0.1:${PGPORT_S}/vin_central"
OLDPW=$(sed -n "s/^const PASSWORD = '\(.*\)';.*/\1/p" "$LIVE_SEED")      # the OLD committed dev password, from the live mirror's file
# Once the patched seed script reaches the live mirror the old password is gone from it and the dev-login checks cannot run.
[ -n "$OLDPW" ] || { echo "the live mirror's seed-dev-users.js no longer holds the old password; the old-login checks need it (use the saved pre-patch copy)"; rmdir "$ROOT/sock" "$ROOT/fakehome" 2>/dev/null; rmdir "$ROOT" 2>/dev/null; trap - EXIT; exit 2; }

# ---- 1. scratch cluster with a restored copy of the latest dump -----------------------------------------------------------
read -r ENC COLL CTYPE < <(psql -h /tmp -p 5432 -U vin -d vin_central -X -A -t -F ' ' -c "SELECT pg_encoding_to_char(encoding), datcollate, datctype FROM pg_database WHERE datname = current_database()")
initdb -D "$ROOT/pg" -U "$USER" -A trust --auth-host=scram-sha-256 --encoding="$ENC" --lc-collate="$COLL" --lc-ctype="$CTYPE" >"$ROOT/initdb.log" 2>&1 || { echo "initdb failed"; exit 2; }
cat >> "$ROOT/pg/postgresql.conf" <<EOF
port = $PGPORT_S
listen_addresses = '127.0.0.1'
unix_socket_directories = '$ROOT/sock'
shared_buffers = 128MB
max_connections = 30
EOF
pg_ctl -D "$ROOT/pg" -l "$ROOT/server.log" -w -t 60 start >/dev/null 2>&1 < /dev/null || { echo "scratch cluster failed to start"; exit 2; }
SQL() { psql -h "$ROOT/sock" -p $PGPORT_S -U "$USER" -X -q -v ON_ERROR_STOP=1 "$@"; }
SQL -d postgres -c "CREATE ROLE vin LOGIN PASSWORD '$SCR_PW'" -c "CREATE DATABASE vin_central OWNER vin" >/dev/null || { echo "role/db create failed"; exit 2; }
DUMP=$(ls -1 "$HOME"/backups/pg/daily/vin_central-*.dump | sort | tail -1)
nice -n 10 pg_restore --exit-on-error -O --role=vin -h "$ROOT/sock" -p $PGPORT_S -U "$USER" -d vin_central "$DUMP" >"$ROOT/restore.log" 2>&1 || { echo "restore failed: $(tail -2 "$ROOT/restore.log")"; exit 2; }
echo "scratch cluster up on 127.0.0.1:$PGPORT_S; restored $(basename "$DUMP"): users=$(SQL -d vin_central -A -t -c 'SELECT count(*) FROM users') vehicles=$(SQL -d vin_central -A -t -c 'SELECT count(*) FROM vehicles')"

# a test user whose password only this run knows (bcrypt hash made with the build's own bcryptjs)
HASH=$(cd "$BUILD" && P="$TEST_PW" node -e 'console.log(require("bcryptjs").hashSync(process.env.P,10))')
# (psql substitutes :'var' only in script text read from stdin or a file, not in -c)
SQL -d vin_central -v h="$HASH" -v e="$TEST_EMAIL" >/dev/null <<'EOSQL' || { echo "test user insert failed"; exit 2; }
INSERT INTO users (email,password_hash,name,role,is_active,created_at,updated_at)
VALUES (:'e',:'h','Scratch Test','superadmin',true,now(),now());
EOSQL

# ---- helpers --------------------------------------------------------------------------------------------------------------
start_api() {  # name port [extra env...]   -> sets LAST_PID; clean environment, scheduler off, no paid keys
  local name=$1 port=$2; shift 2
  ( cd "$BUILD" || exit 1
    env -i PATH="$PATH" HOME="$ROOT/fakehome" NODE_ENV=development PORT="$port" DATABASE_URL="$DBURL" \
      SCHEDULER_ENABLED=false FRONTEND_ORIGIN=http://localhost:5199 "$@" \
      node dist/main.js > "$ROOT/$name.log" 2>&1 < /dev/null &
    echo $! > "$ROOT/$name.pid" )
  LAST_PID=$(cat "$ROOT/$name.pid"); PIDS+=("$LAST_PID")
}
wait_up() {  # port pid -> 0 when /api/health/live answers
  local i; for i in $(seq 1 60); do
    kill -0 "$2" 2>/dev/null || return 1
    [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$1/api/health/live")" = 200 ] && return 0
    sleep 1; done; return 1
}
code() { curl -s -o "$ROOT/body.json" -w '%{http_code}' --max-time 10 "$@"; }
login_code() {  # port email password -> http code; token (if any) left in $ROOT/token (private file)
  local c; c=$(printf '{"email":"%s","password":"%s"}' "$2" "$3" | code -X POST -H 'content-type: application/json' --data-binary @- "http://127.0.0.1:$1/api/auth/login")
  if [ "$c" = 200 ] || [ "$c" = 201 ]; then node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).accessToken||"")' "$ROOT/body.json" > "$ROOT/token"; else : > "$ROOT/token"; fi
  echo "$c"
}
authed() { local port=$1 path=$2; code -H "Authorization: Bearer $(cat "$ROOT/token")" "http://127.0.0.1:$port$path"; }

# ---- T1/T2: fail fast ------------------------------------------------------------------------------------------------------
echo "== fail-fast"
( cd "$BUILD" && timeout 60 env -i PATH="$PATH" HOME="$ROOT/fakehome" PORT=3196 DATABASE_URL="$DBURL" SCHEDULER_ENABLED=false node dist/main.js > "$ROOT/t1.log" 2>&1 ); rc=$?
check "boot with JWT_SECRET unset exits non-zero (rc=$rc)" test "$rc" -ne 0 -a "$rc" -ne 124
check "  ...and the message names JWT_SECRET" grep -q 'JWT_SECRET' "$ROOT/t1.log"
check "  ...and nothing listened on 3196" bash -c "! ss -ltn | grep -qE '[:.]3196 '"
( cd "$BUILD" && timeout 60 env -i PATH="$PATH" HOME="$ROOT/fakehome" PORT=3196 DATABASE_URL="$DBURL" SCHEDULER_ENABLED=false JWT_SECRET=dev-only-change-me node dist/main.js > "$ROOT/t2.log" 2>&1 ); rc=$?
check "boot with the OLD default secret exits non-zero (rc=$rc)" test "$rc" -ne 0 -a "$rc" -ne 124
check "  ...and the message says it is the old published default" grep -q 'old default' "$ROOT/t2.log"
( cd "$BUILD" && timeout 60 env -i PATH="$PATH" HOME="$ROOT/fakehome" PORT=3196 DATABASE_URL="$DBURL" SCHEDULER_ENABLED=false JWT_SECRET='   ' node dist/main.js > "$ROOT/t3.log" 2>&1 ); rc=$?
check "boot with a blank JWT_SECRET exits non-zero (rc=$rc)" test "$rc" -ne 0 -a "$rc" -ne 124

# ---- T3: HOST=127.0.0.1 ---------------------------------------------------------------------------------------------------
echo "== bind 127.0.0.1 (HOST=127.0.0.1) on :$API_A"
start_api a $API_A JWT_SECRET="$JWT" WORKER_TOKEN="$WTOK" HOST=127.0.0.1; PA=$LAST_PID
if wait_up $API_A "$PA"; then ok "API booted with a real secret and HOST=127.0.0.1"; else bad "API did not come up (see log)"; tail -5 "$ROOT/a.log"; fi
listen=$(ss -ltnH | awk -v p=":$API_A" '$4 ~ p"$" {print $4}' | tr '\n' ' ')
check "ss shows only 127.0.0.1:$API_A ($listen)" test "$listen" = "127.0.0.1:$API_A "
for a in $(ip -o -4 addr show scope global | awk '{split($4,x,"/"); print x[1]}'); do
  curl -s -o /dev/null --connect-timeout 3 "http://$a:$API_A/api/health/live"; rc=$?
  check "connection to $a:$API_A is refused (curl rc=$rc)" test "$rc" -eq 7
done
vite_ok=$(node -e 'fetch("http://localhost:'$API_A'/api/health/live").then(r=>process.stdout.write(String(r.status))).catch(e=>process.stdout.write("ERR "+(e.cause&&e.cause.code||e.message)))')
check "Vite proxy target http://localhost:$API_A reaches the 127.0.0.1-only listener from node 22 (got $vite_ok)" test "$vite_ok" = 200

# ---- T4: login for a real (scratch) user ------------------------------------------------------------------------------------
echo "== login"
c=$(login_code $API_A "$TEST_EMAIL" "$TEST_PW"); check "login of a stage user returns 200/201 (got $c)" bash -c '[ "'"$c"'" = 200 ] || [ "'"$c"'" = 201 ]'
c=$(authed $API_A /api/auth/me); check "GET /api/auth/me with the token returns 200 (got $c)" test "$c" = 200
c=$(authed $API_A "/api/vehicles?pageSize=1"); check "GET /api/vehicles with the token returns 200 (got $c)" test "$c" = 200
c=$(code "http://127.0.0.1:$API_A/api/vehicles?pageSize=1"); check "GET /api/vehicles without a token returns 401 (got $c)" test "$c" = 401
c=$(login_code $API_A "$TEST_EMAIL" "wrong-$TEST_PW"); check "login with a wrong password returns 401 (got $c)" test "$c" = 401

# ---- T5: old dev logins before and after the SQL --------------------------------------------------------------------------
echo "== old dev logins (@local.test), before and after deactivate-dev-users.sql"
c=$(login_code $API_A dev.admin@local.test "$OLDPW"); echo "info  before the SQL: dev.admin@local.test with the old committed password returns $c (200/201 = the hole this closes)"
cp "$ROOT/token" "$ROOT/token-dev"
SQL -d vin_central -f "$TOOLS/hygiene/deactivate-dev-users.sql" > "$ROOT/deactivate.out" 2>&1; rc=$?
check "deactivate-dev-users.sql ran (rc=$rc)" test "$rc" -eq 0
check "  ...it changed exactly 3 rows" grep -qE '^ *3$' "$ROOT/deactivate.out"
check "  ...the output holds no password hash" bash -c "! grep -q '\\\$2[aby]\\\$' '$ROOT/deactivate.out'"
for u in dev.superadmin@local.test dev.admin@local.test dev.expert@local.test; do
  c=$(login_code $API_A "$u" "$OLDPW"); check "after the SQL, login $u returns 401 (got $c)" test "$c" = 401
done
sleep 12   # the API caches a user row for 10 s
cp "$ROOT/token-dev" "$ROOT/token"; c=$(authed $API_A /api/auth/me)
if [ -s "$ROOT/token-dev" ]; then check "a session opened before the SQL is cut within 12 s (got $c)" test "$c" = 401; else echo "info  no pre-SQL token to test (old login did not work in this copy)"; fi
c=$(login_code $API_A "$TEST_EMAIL" "$TEST_PW"); check "the stage user still logs in after the SQL (got $c)" bash -c '[ "'"$c"'" = 200 ] || [ "'"$c"'" = 201 ]'
SQL -d vin_central -f "$TOOLS/hygiene/deactivate-dev-users.sql" > "$ROOT/deactivate2.out" 2>&1; check "running it twice is harmless (rc=$?)" grep -qE '^ *0$' "$ROOT/deactivate2.out"
SQL -d vin_central -f "$TOOLS/hygiene/reactivate-dev-users.sql" > "$ROOT/reactivate.out" 2>&1; check "reactivate-dev-users.sql restores them (rc=$?)" grep -qE '^ *3$' "$ROOT/reactivate.out"
SQL -d vin_central -f "$TOOLS/hygiene/deactivate-dev-users.sql" > "$ROOT/deactivate3.out" 2>&1
SQL -d vin_central -c "UPDATE users SET is_active=false WHERE role='superadmin' AND lower(email) NOT LIKE '%@local.test'" >/dev/null
SQL -d vin_central -c "UPDATE users SET is_active=true WHERE lower(email) LIKE 'dev.%@local.test'" >/dev/null
SQL -d vin_central -f "$TOOLS/hygiene/deactivate-dev-users.sql" > "$ROOT/deactivate4.out" 2>&1; rc=$?
check "the SQL refuses when no other superadmin would remain (rc=$rc)" test "$rc" -ne 0
SQL -d vin_central -c "UPDATE users SET is_active=true WHERE role='superadmin' AND lower(email) NOT LIKE '%@local.test'" >/dev/null
SQL -d vin_central -f "$TOOLS/hygiene/deactivate-dev-users.sql" >/dev/null 2>&1

# ---- T6: worker token -------------------------------------------------------------------------------------------------------
echo "== worker token (timing-safe compare)"
w() { code -H "x-worker-token: $1" "http://127.0.0.1:$API_A/api/worker-api/jobs?limit=1"; }
c=$(w "$WTOK"); check "correct token returns 200 (got $c)" test "$c" = 200
c=$(w "${WTOK:0:63}x"); check "same length, last character wrong returns 401 (got $c)" test "$c" = 401
c=$(w "${WTOK:0:10}"); check "shorter token returns 401 (got $c)" test "$c" = 401
c=$(w "${WTOK}${WTOK}"); check "longer token returns 401 (got $c)" test "$c" = 401
c=$(code "http://127.0.0.1:$API_A/api/worker-api/jobs?limit=1"); check "no header returns 401 (got $c)" test "$c" = 401
c=$(w ""); check "empty header returns 401 (got $c)" test "$c" = 401
out=$(cd "$BUILD" && node -e '
  const {workerTokenMatches:m}=require("./dist/workers/worker-jobs.controller.js");
  const r=[m("abc","abc")===true,m("abc","abd")===false,m("abc","ab")===false,m("","")===false,m("","x")===false,m("abc",undefined)===false,m("abc",["abc"])===false];
  process.stdout.write(r.every(Boolean)?"ok":"bad:"+r.join(","));')
check "workerTokenMatches unit cases ($out)" test "$out" = ok
kill "$PA" 2>/dev/null; sleep 1
start_api wnone 3195 JWT_SECRET="$JWT" HOST=127.0.0.1; PW0=$LAST_PID
if wait_up 3195 "$PW0"; then
  c=$(code -H "x-worker-token: anything" "http://127.0.0.1:3195/api/worker-api/jobs?limit=1"); check "with WORKER_TOKEN unset the worker routes stay closed (got $c)" test "$c" = 401
else bad "API without WORKER_TOKEN did not boot"; fi
kill "$PW0" 2>/dev/null; sleep 1

# ---- T7: default HOST is unchanged (Kubernetes image has no HOST) ---------------------------------------------------------------
echo "== default bind (HOST unset) on :$API_B"
start_api b $API_B JWT_SECRET="$JWT"; PB=$LAST_PID
if wait_up $API_B "$PB"; then
  listen=$(ss -ltnH | awk -v p=":$API_B" '$4 ~ p"$" {print $4}' | tr '\n' ' ')
  check "HOST unset keeps the old behaviour: all interfaces ($listen)" bash -c "echo '$listen' | grep -qE '^(0\.0\.0\.0|\*|\[::\]):$API_B '"
else bad "API (HOST unset) did not boot"; fi
kill "$PB" 2>/dev/null; sleep 1

# ---- T8: presenter logins ---------------------------------------------------------------------------------------------------
echo "== presenter-logins.js (scratch DB only)"
PGENV=(env PGHOST=127.0.0.1 PGPORT=$PGPORT_S PGUSER=vin PGDATABASE=vin_central PGPASSWORD="$SCR_PW" NODE_PATH="$BUILD/node_modules")
OUTF="$ROOT/presenter.env"; PRIORF="$ROOT/presenter.prior.tsv"
before=$(SQL -d vin_central -A -t -c "SELECT md5(string_agg(email||password_hash||is_active::text, ',' ORDER BY id)) FROM users")
"${PGENV[@]}" node "$TOOLS/hygiene/presenter-logins.js" --out "$OUTF" --prior "$PRIORF" > "$ROOT/pl-dry.out" 2>&1; rc=$?
check "dry run exits 0 and says it would act (rc=$rc)" grep -q 'would reset' "$ROOT/pl-dry.out"
check "dry run changed nothing and wrote no file" bash -c "[ ! -e '$OUTF' ] && [ ! -e '$PRIORF' ] && [ '$before' = \"\$(psql -h '$ROOT/sock' -p $PGPORT_S -U "$USER" -d vin_central -X -A -t -c \"SELECT md5(string_agg(email||password_hash||is_active::text, ',' ORDER BY id)) FROM users\")\" ]"
"${PGENV[@]}" node "$TOOLS/hygiene/presenter-logins.js" --apply --out "$OUTF" --prior "$PRIORF" > "$ROOT/pl-apply.out" 2>&1; rc=$?
check "apply exits 0 (rc=$rc)" test "$rc" -eq 0
check "credentials file mode is 600 ($(stat -c %a "$OUTF" 2>/dev/null))" test "$(stat -c %a "$OUTF" 2>/dev/null)" = 600
check "prior-hash file mode is 600 ($(stat -c %a "$PRIORF" 2>/dev/null))" test "$(stat -c %a "$PRIORF" 2>/dev/null)" = 600
check "the script printed no password (its output does not contain either password)" bash -c "
  for k in PRESENTER_ADMIN_PASSWORD PRESENTER_EXPERT_PASSWORD; do v=\$(grep -m1 \"^\$k=\" '$OUTF' | cut -d= -f2-); [ -n \"\$v\" ] || exit 1; grep -qF -- \"\$v\" '$ROOT/pl-apply.out' && exit 1; done; exit 0"
start_api c $API_A JWT_SECRET="$JWT" HOST=127.0.0.1; PC=$LAST_PID; wait_up $API_A "$PC" || bad "API for presenter test did not boot"
AE=$(grep -m1 '^PRESENTER_ADMIN_EMAIL=' "$OUTF" | cut -d= -f2-); AP=$(grep -m1 '^PRESENTER_ADMIN_PASSWORD=' "$OUTF" | cut -d= -f2-)
EE=$(grep -m1 '^PRESENTER_EXPERT_EMAIL=' "$OUTF" | cut -d= -f2-); EP=$(grep -m1 '^PRESENTER_EXPERT_PASSWORD=' "$OUTF" | cut -d= -f2-)
c=$(login_code $API_A "$AE" "$AP"); check "presenter admin login works (got $c)" bash -c '[ "'"$c"'" = 200 ] || [ "'"$c"'" = 201 ]'
c=$(authed $API_A /api/users); check "  ...and it is an admin (GET /api/users returns 200, got $c)" test "$c" = 200
c=$(login_code $API_A "$EE" "$EP"); check "presenter expert login works (got $c)" bash -c '[ "'"$c"'" = 200 ] || [ "'"$c"'" = 201 ]'
c=$(authed $API_A /api/users); check "  ...and it is an expert (GET /api/users returns 403, got $c)" test "$c" = 403
"${PGENV[@]}" node "$TOOLS/hygiene/presenter-logins.js" --apply --out "$OUTF" --prior "$PRIORF" > "$ROOT/pl-again.out" 2>&1; rc=$?
check "a second apply is refused so the original hashes cannot be lost (rc=$rc)" test "$rc" -ne 0
"${PGENV[@]}" node "$TOOLS/hygiene/presenter-logins.js" --rollback --apply --out "$OUTF" --prior "$PRIORF" > "$ROOT/pl-rb.out" 2>&1; rc=$?
after=$(SQL -d vin_central -A -t -c "SELECT md5(string_agg(email||password_hash||is_active::text, ',' ORDER BY id)) FROM users")
check "rollback exits 0 and the users table is byte-identical to before (rc=$rc)" test "$rc" -eq 0 -a "$before" = "$after"
sleep 1; c=$(login_code $API_A "$AE" "$AP"); check "after rollback the presenter password no longer works (got $c)" test "$c" = 401
kill "$PC" 2>/dev/null; sleep 1

# ---- T9: seed-dev-users.js guards -------------------------------------------------------------------------------------------
echo "== seed-dev-users.js guards"
SEED="$BUILD/scripts/seed-dev-users.js"
( cd "$BUILD" && env -i PATH="$PATH" HOME="$ROOT/fakehome" DATABASE_URL="$DBURL" node "$SEED" > "$ROOT/s1.out" 2>&1 ); rc=$?
check "without APP_ENV=local it refuses (rc=$rc)" bash -c "[ $rc -eq 1 ] && grep -q 'not \"local\"' '$ROOT/s1.out'"
( cd "$BUILD" && env -i PATH="$PATH" HOME="$HOME" APP_ENV=local DATABASE_URL="$DBURL" node "$SEED" > "$ROOT/s2.out" 2>&1 ); rc=$?
check "with APP_ENV=local ON THE HOST it still refuses (rc=$rc)" bash -c "[ $rc -eq 1 ] && grep -q 'service host' '$ROOT/s2.out'"
( cd "$BUILD" && env -i PATH="$PATH" HOME="$ROOT/fakehome" APP_ENV=local DATABASE_URL="postgres://x:y@db.example.com:5432/vin_central" node "$SEED" > "$ROOT/s3.out" 2>&1 ); rc=$?
check "with APP_ENV=local but a non-local database it refuses (rc=$rc)" bash -c "[ $rc -eq 1 ] && grep -q 'not a local database' '$ROOT/s3.out'"
( cd "$BUILD" && env -i PATH="$PATH" HOME="$ROOT/fakehome" APP_ENV=local SSH_CONNECTION="a 1 b 2" DATABASE_URL="$DBURL" node "$SEED" > "$ROOT/s4.out" 2>&1 ); rc=$?
check "inside an ssh session it refuses (rc=$rc)" test "$rc" -eq 1
( cd "$BUILD" && env -i PATH="$PATH" HOME="$ROOT/fakehome" APP_ENV=local DATABASE_URL="$DBURL" node "$SEED" > "$ROOT/s5.out" 2>&1 ); rc=$?
check "on a clean 'laptop-like' home against a local scratch DB it runs (rc=$rc)" test "$rc" -eq 0
SF="$ROOT/fakehome/.vin-dev-seed-password"
check "  ...password file is mode 600 ($(stat -c %a "$SF" 2>/dev/null))" test "$(stat -c %a "$SF" 2>/dev/null)" = 600
check "  ...its output does not contain the password" bash -c "! grep -qF -- \"\$(head -1 '$SF')\" '$ROOT/s5.out'"
check "  ...and the source file no longer contains the old committed password" bash -c "! grep -qF -- '$OLDPW' '$SEED'"
start_api d $API_A JWT_SECRET="$JWT" HOST=127.0.0.1; PD=$LAST_PID; wait_up $API_A "$PD" || bad "API for seed test did not boot"
c=$(login_code $API_A dev.admin@local.test "$(head -1 "$SF")"); check "the freshly seeded dev login works with the generated password (got $c)" bash -c '[ "'"$c"'" = 200 ] || [ "'"$c"'" = 201 ]'
c=$(login_code $API_A dev.admin@local.test "$OLDPW"); check "the old committed password does NOT work after a reseed (got $c)" test "$c" = 401
kill "$PD" 2>/dev/null; sleep 1

echo
echo "SUMMARY: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
