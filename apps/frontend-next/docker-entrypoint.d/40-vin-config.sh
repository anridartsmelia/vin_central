#!/bin/sh
# Write the SPA's runtime config from the environment.
#
# The nginx:alpine base image runs everything in /docker-entrypoint.d/*.sh
# before starting nginx, so this needs no custom ENTRYPOINT.
#
# API_BASE_URL:
#   /api                                              (default) same-origin,
#       proxied to the backend by nginx — no CORS involved.
#   https://vin-central-api-test.caucasusauto.com/api  call another host
#       directly; the backend's FRONTEND_ORIGIN must allow this page's origin.
set -eu

API_BASE_URL="${API_BASE_URL:-/api}"
TARGET=/usr/share/nginx/html/config.js

# JSON-escape backslashes and double quotes so an odd value can't produce
# broken JavaScript (which would blank the page).
ESCAPED=$(printf '%s' "$API_BASE_URL" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')

cat > "$TARGET" <<EOF
window.__VIN_CONFIG__ = { apiBaseUrl: "${ESCAPED}" };
EOF

echo "[vin-config] apiBaseUrl=${API_BASE_URL}"
