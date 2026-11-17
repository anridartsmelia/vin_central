#!/usr/bin/env bash
# tools/demo/gen-env.sh - create the DEMO env files in ~/platform/env (mode 600). RUNS ON THE HOST ONLY.
#
#   gen-env.sh            create the files that do not exist yet (an existing file is left exactly as it is)
#   gen-env.sh --rotate   create them all again with NEW secrets (every demo session ends: new JWT secret; new ES256 pair)
#   gen-env.sh --check    key names, modes, and the consistency checks (DSNs target the demo database; the trusted key matches the signer)
#
# Files (KEY names only are ever shown):
#   demo-api.env      DATABASE_URL (role vin_core, database vin_central_demo), JWT_SECRET (new random, distinct from stage),
#                     JWT_ISSUER=vin-central-demo, COOKIE_NAME=vc_session_demo, ASSERTION_PRIVATE_KEY + ASSERTION_KID (a NEW ES256 key pair),
#                     WORKER_TOKEN (random; the legacy worker token stays OFF), and the PAID keys BLANK:
#                     APIAUCTIONS_API_TOKEN, CARFAX_USER, CARFAX_PASSWORD, ANTHROPIC_API_KEY (add them later by editing the file, then restart demo-nest)
#   demo-models.env   DATABASE_URL_MODELS (role vin_models, vin_central_demo), PYTHON_TRUSTED_KEYS (the public half of the demo pair)
#   demo-batch.env    DATABASE_URL_BATCH (role vin_batch, vin_central_demo)
#   demo-service-tokens.env  SERVICE_TOKEN_MODELS_API, SERVICE_TOKEN_WORKER_BATCH, SERVICE_TOKEN_WORKER_GPU, SERVICE_TOKEN_WORKER_SCRAPE (random)
# The database roles are cluster-global on the stage cluster, so the demo DSNs reuse the STAGE role passwords (read from the stage env files,
# with the database name replaced in a pipe; nothing is printed). Secrets come from openssl straight into the files.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=demo-gen-env
. "$HERE/lib.sh"
need_cmds openssl base64 sed
umask 077
MODE=create
case "${1:-}" in "") :;; --rotate) MODE=rotate;; --check) MODE=check;; *) die "usage: gen-env.sh [--rotate|--check]";; esac
mkdir -p "$ENVDIR" "$DEMO_RUN"; chmod 700 "$ENVDIR"

demo_dsn() { # SRCFILE KEY -> the stage DSN with /vin_central_stage replaced by /vin_central_demo (stdout; caller keeps it in a variable)
  local v
  v=$(envget "$1" "$2") || return 1
  [ -n "$v" ] || { echo "$2 is empty in $1" >&2; return 1; }
  dsn_check "$v" "$STAGE_DB" || { echo "$2 in $1 does not target the stage database; refusing to derive a demo DSN from it" >&2; return 1; }
  printf '%s' "$v" | sed "s#/$STAGE_DB#/$DEMO_DB#"
}

write_file() { # FILE  (content on stdin) - atomic, mode 600, never over an existing file unless --rotate
  local f=$1 tmp
  if [ -e "$f" ] && [ "$MODE" != rotate ]; then cat > /dev/null; log "keep $f (exists; --rotate replaces it)"; return 0; fi
  tmp=$f.tmp.$$
  ( umask 077; cat > "$tmp" ) || die "cannot write $tmp"
  chmod 600 "$tmp"; mv -f "$tmp" "$f"
  log "wrote $f (keys: $(env_keys "$f"))"
}

rand_hex() { openssl rand -hex "$1"; }

cmd_create() {
  if [ "$MODE" = rotate ] && [ -e "$ENV_API" ]; then
    local bk=$PLATFORM/rollback/env-backups/demo-$(date -u +%Y%m%dT%H%M%SZ)
    mkdir -p "$bk"; chmod 700 "$bk"; cp -p "$ENVDIR"/demo-*.env "$bk"/ 2>/dev/null; log "rotate: previous demo env files saved to $bk (mode 600)"
  fi
  local core models batch
  core=$(demo_dsn "$ENVDIR/stage-api.env" DATABASE_URL) || die "no stage DSN for vin_core"
  models=$(demo_dsn "$ENVDIR/stage-models.env" DATABASE_URL_MODELS) || die "no stage DSN for vin_models"
  batch=$(demo_dsn "$ENVDIR/stage-batch.env" DATABASE_URL_BATCH) || die "no stage DSN for vin_batch"
  if [ ! -e "$ENV_API" ] || [ ! -e "$ENV_MODELS" ] || [ "$MODE" = rotate ]; then
    # a NEW ES256 (P-256) pair: the private half for Nest (base64 of the PKCS8 PEM), the public half for Python (base64 of the SPKI PEM)
    local pem priv pub kid
    pem=$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 2>/dev/null) || die "openssl genpkey failed"
    priv=$(printf '%s\n' "$pem" | openssl pkcs8 -topk8 -nocrypt 2>/dev/null | base64 -w0) || die "pkcs8 failed"
    pub=$(printf '%s\n' "$pem" | openssl pkey -pubout 2>/dev/null | base64 -w0) || die "pubout failed"
    pem=""
    [ -n "$priv" ] && [ -n "$pub" ] || die "key generation produced nothing"
    kid="vin-demo-$(date -u +%Y%m%d)"
    MODE_SAVE=$MODE; MODE=rotate   # the two halves must be written together
    {
      printf 'DATABASE_URL=%s\n' "$core"
      printf 'JWT_SECRET=%s\n' "$(rand_hex 48)"
      printf 'JWT_ISSUER=vin-central-demo\n'
      printf 'COOKIE_NAME=vc_session_demo\n'
      printf 'ASSERTION_PRIVATE_KEY=%s\n' "$priv"
      printf 'ASSERTION_KID=%s\n' "$kid"
      printf 'WORKER_TOKEN=%s\n' "$(rand_hex 32)"
      printf '# paid upstreams: BLANK in the demo (scrapers and paid AI/CarFax/auction calls are off). Fill in and restart demo-nest to enable.\n'
      printf 'APIAUCTIONS_API_TOKEN=\nCARFAX_USER=\nCARFAX_PASSWORD=\nANTHROPIC_API_KEY=\n'
    } | write_file "$ENV_API"
    {
      printf 'DATABASE_URL_MODELS=%s\n' "$models"
      printf 'PYTHON_TRUSTED_KEYS=%s:%s\n' "$kid" "$pub"
    } | write_file "$ENV_MODELS"
    MODE=$MODE_SAVE
    priv=""; pub=""
  else
    log "keep $ENV_API and $ENV_MODELS (exist; --rotate replaces them)"
  fi
  printf 'DATABASE_URL_BATCH=%s\n' "$batch" | write_file "$ENV_BATCH"
  {
    printf 'SERVICE_TOKEN_MODELS_API=%s\n' "$(rand_hex 32)"
    printf 'SERVICE_TOKEN_WORKER_BATCH=%s\n' "$(rand_hex 32)"
    printf 'SERVICE_TOKEN_WORKER_GPU=%s\n' "$(rand_hex 32)"
    printf 'SERVICE_TOKEN_WORKER_SCRAPE=%s\n' "$(rand_hex 32)"
  } | write_file "$ENV_TOKENS"
  core=""; models=""; batch=""
  cmd_check
}

cmd_check() {
  local rc=0 f v s
  for f in "$ENV_API" "$ENV_MODELS" "$ENV_BATCH" "$ENV_TOKENS"; do
    if [ ! -f "$f" ]; then echo "FAIL: $f missing"; rc=1; continue; fi
    echo "$(stat -c %a "$f") $f: $(env_keys "$f")"
    [ "$(stat -c %a "$f")" = 600 ] || { echo "FAIL: $f is not mode 600"; rc=1; }
  done
  [ "$rc" = 0 ] || return 1
  v=$(envget "$ENV_API" DATABASE_URL); dsn_check "$v" "$DEMO_DB" && echo "ok: DATABASE_URL targets 127.0.0.1:5434/$DEMO_DB" || { echo "FAIL: DATABASE_URL"; rc=1; }
  v=$(envget "$ENV_MODELS" DATABASE_URL_MODELS); dsn_check "$v" "$DEMO_DB" && echo "ok: DATABASE_URL_MODELS targets 127.0.0.1:5434/$DEMO_DB" || { echo "FAIL: DATABASE_URL_MODELS"; rc=1; }
  v=$(envget "$ENV_BATCH" DATABASE_URL_BATCH); dsn_check "$v" "$DEMO_DB" && echo "ok: DATABASE_URL_BATCH targets 127.0.0.1:5434/$DEMO_DB" || { echo "FAIL: DATABASE_URL_BATCH"; rc=1; }
  v=$(envget "$ENV_API" JWT_SECRET); s=$(envget "$ENVDIR/stage-api.env" JWT_SECRET)
  if [ -n "$v" ] && [ "$v" != "$s" ]; then echo "ok: JWT_SECRET set and distinct from stage"; else echo "FAIL: JWT_SECRET empty or equal to stage"; rc=1; fi
  v=$(envget "$ENV_API" ASSERTION_PRIVATE_KEY); s=$(envget "$ENVDIR/stage-api.env" ASSERTION_PRIVATE_KEY)
  if [ -n "$v" ] && [ "$v" != "$s" ]; then echo "ok: ASSERTION_PRIVATE_KEY set and distinct from stage"; else echo "FAIL: ASSERTION_PRIVATE_KEY empty or equal to stage"; rc=1; fi
  # the trusted public key must be the public half of the signer (derived here, compared, never printed)
  local derived trusted kid
  derived=$(printf '%s' "$v" | base64 -d 2>/dev/null | openssl pkey -pubout 2>/dev/null | base64 -w0)
  kid=$(envget "$ENV_API" ASSERTION_KID)
  trusted=$(envget "$ENV_MODELS" PYTHON_TRUSTED_KEYS)
  if [ -n "$derived" ] && [ "$trusted" = "$kid:$derived" ]; then echo "ok: PYTHON_TRUSTED_KEYS is the public half of the demo signer (kid $kid)"; else echo "FAIL: PYTHON_TRUSTED_KEYS does not match ASSERTION_PRIVATE_KEY/ASSERTION_KID"; rc=1; fi
  v=""; s=""; derived=""; trusted=""
  local k empty=""
  for k in APIAUCTIONS_API_TOKEN CARFAX_USER CARFAX_PASSWORD ANTHROPIC_API_KEY; do
    [ -z "$(envget "$ENV_API" "$k")" ] && empty="$empty $k"
  done
  echo "paid keys blank in demo-api.env:${empty:- none} (blank = that upstream is off)"
  [ "$(envget "$ENV_API" COOKIE_NAME)" = vc_session_demo ] && echo "ok: COOKIE_NAME vc_session_demo" || { echo "FAIL: COOKIE_NAME"; rc=1; }
  return $rc
}

case "$MODE" in
  check) cmd_check;;
  *) cmd_create;;
esac
