#!/usr/bin/env bash
# Build the Kubernetes Secrets from filled .env files.
#
#   ./make-secrets.sh backend.env worker.env  >  secrets.yaml
#   kubectl apply -f secrets.yaml
#
# Or pipe straight in without ever writing secrets to disk:
#   ./make-secrets.sh backend.env worker.env | kubectl apply -f -
#
# Why this exists: hand-editing the example YAML gets indentation and multi-line
# values (the Google Drive private key in particular) wrong. This reads plain
# KEY=value files and emits correct YAML.
#
# The generated file contains real credentials — never commit it.
set -euo pipefail

BACKEND_ENV="${1:-}"
WORKER_ENV="${2:-}"
NAMESPACE="${NAMESPACE:-vin-central}"

if [[ -z "$BACKEND_ENV" || -z "$WORKER_ENV" ]]; then
  cat >&2 <<'USAGE'
usage: make-secrets.sh <backend.env> <worker.env>  > secrets.yaml

  backend.env  keys for vin-central-secrets (DATABASE_URL, JWT_SECRET, …)
  worker.env   keys for worker-secrets      (WORKER_TOKEN, COPART_*, …)

Start from apps/backend/.env.example and apps/scrapers/.env.example.
USAGE
  exit 2
fi

# Keys that belong in each secret. Anything else in the .env is ignored, so a
# local dev file with extra keys (RAD_DIR, PORT, …) can be reused as-is.
BACKEND_KEYS=(
  DATABASE_URL JWT_SECRET JWT_EXPIRES_IN
  SUPERADMIN_EMAIL SUPERADMIN_PASSWORD
  WORKER_TOKEN FRONTEND_ORIGIN
  APIAUCTIONS_API_TOKEN APIAUCTIONS_BASE_URL
  NHTSA_BASE_URL
  CARFAX_BASE_URL CARFAX_USER CARFAX_PASSWORD
  STORAGE_DRIVER S3_ENDPOINT S3_BUCKET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_PREFIX S3_REGION S3_FORCE_PATH_STYLE
)
WORKER_KEYS=(
  WORKER_TOKEN
  COPART_EMAIL COPART_PASSWORD COPART_SEARCH_QUERY
  IAAI_EMAIL IAAI_PASSWORD
  AUTOHELPERBOT_EMAIL AUTOHELPERBOT_PASSWORD
  AUTOASTAT_EMAIL AUTOASTAT_PASSWORD
)

# Read KEY from an env file: last occurrence wins, surrounding quotes stripped.
read_key() {
  local file="$1" key="$2" line
  line=$(grep -E "^${key}=" "$file" | tail -1 || true)
  [[ -z "$line" ]] && return 1
  line="${line#*=}"
  line="${line%\"}"; line="${line#\"}"
  line="${line%\'}"; line="${line#\'}"
  printf '%s' "$line"
}

emit_secret() {
  local name="$1" file="$2"; shift 2
  local keys=("$@") missing=()

  echo "apiVersion: v1"
  echo "kind: Secret"
  echo "metadata:"
  echo "  name: $name"
  echo "  namespace: $NAMESPACE"
  echo "type: Opaque"
  echo "data:"
  for key in "${keys[@]}"; do
    local value
    if ! value=$(read_key "$file" "$key"); then
      missing+=("$key"); continue
    fi
    [[ -z "$value" ]] && { missing+=("$key"); continue; }
    # base64 rather than stringData: survives newlines, quotes and the
    # literal \n escapes in the Drive private key without any YAML quoting.
    printf '  %s: %s\n' "$key" "$(printf '%s' "$value" | base64 | tr -d '\n')"
  done
  if ((${#missing[@]})); then
    printf '# not set in %s: %s\n' "$(basename "$file")" "${missing[*]}"
    printf 'warning: %s — unset keys: %s\n' "$name" "${missing[*]}" >&2
  fi
}

emit_secret vin-central-secrets "$BACKEND_ENV" "${BACKEND_KEYS[@]}"
echo "---"
emit_secret worker-secrets "$WORKER_ENV" "${WORKER_KEYS[@]}"

# The two WORKER_TOKEN values must match or workers get 401 on every claim.
b=$(read_key "$BACKEND_ENV" WORKER_TOKEN || echo "")
w=$(read_key "$WORKER_ENV" WORKER_TOKEN || echo "")
if [[ -n "$b" && -n "$w" && "$b" != "$w" ]]; then
  echo "ERROR: WORKER_TOKEN differs between the two files — workers will be rejected." >&2
  exit 1
fi
