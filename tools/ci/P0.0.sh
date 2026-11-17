#!/usr/bin/env bash
# tools/ci/P0.0.sh - P0.0 secret provisioning check (HOST ONLY): modes, key NAMES against the expected list and CONFIG.md, and a leak
# scan of logs and repositories for the secret VALUES. No value is printed: names, modes, counts and file names only.
P=$HOME/platform; E=$P/env; X=$P/tools/ci/P0.0.expected-keys.txt
CFG=$P/current-stage/platform/deploy/CONFIG.md
rc=0; ok() { echo "ok:   $*"; }; bad() { echo "FAIL: $*"; rc=1; }
[ "$(stat -c %a "$E")" = 700 ] && ok "$E is mode 700" || bad "$E is mode $(stat -c %a "$E")"
while read -r f keys; do
  case "$f" in ''|\#*) continue;; esac
  [ -f "$E/$f" ] || { bad "$f missing"; continue; }
  [ "$(stat -c %a "$E/$f")" = 600 ] && ok "$f is mode 600" || bad "$f is mode $(stat -c %a "$E/$f")"
  have=$(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$E/$f" | sort | tr '\n' ' '); want=$(echo $keys | tr ' ' '\n' | sort | tr '\n' ' ')
  [ "$have" = "$want" ] && ok "$f key names match the expected list ($(echo $want | wc -w) keys)" || bad "$f key names differ: have [$have] expected [$want]"
  if [ -f "$CFG" ]; then for k in $keys; do grep -q "\`$k\`" "$CFG" || bad "$k (in $f) is not named in deploy/CONFIG.md"; done; fi
done < "$X"
[ -f "$CFG" ] && ok "every key name is also named in deploy/CONFIG.md" || echo "note: $CFG not found (sync a release first); CONFIG.md comparison skipped"
for k in APIAUCTIONS_API_TOKEN CARFAX_USER CARFAX_PASSWORD ANTHROPIC_API_KEY; do
  [ -z "$(sed -n "s/^$k=//p" "$E/stage-api.env")" ] && ok "$k is BLANK in stage-api.env" || bad "$k is NOT blank in stage-api.env"
done
# leak scan: every value of 16+ characters from the env files, searched in text files of logs, rollback notes, tools and the repositories
T=$(mktemp -d "$P/scratch/p00-leak.XXXXXX"); chmod 700 "$T"; trap 'rm -rf "$T"' EXIT
# Only keys that hold a secret: names containing PASSWORD, SECRET, TOKEN or PRIVATE_KEY. COOKIE_NAME, ASSERTION_KID, HOST, PORT, the public
# PYTHON_TRUSTED_KEYS and the like are not secrets and legitimately appear in documents (a first version scanned them and flagged the
# cookie name vc_session_stage in the plan). A DSN holds a secret only in its password part, so only that part is searched.
cat "$E"/*.env | sed -n 's/^\([A-Z][A-Z0-9_]*\(PASSWORD\|SECRET\|TOKEN\|PRIVATE_KEY\)[A-Z0-9_]*\)=//p' | awk 'length($0) >= 16' | sort -u > "$T/values"; chmod 600 "$T/values"
cat "$E"/*.env | sed -n 's#^DATABASE_URL[A-Z_]*=[a-z]*://[^:]*:\([^@]*\)@.*#\1#p' | awk 'length($0) >= 16' >> "$T/values"; sort -u "$T/values" -o "$T/values"
n=$(wc -l < "$T/values")
hits=$(grep -rIlF -f "$T/values" --exclude-dir=node_modules --exclude-dir=.venv --exclude-dir=venv --exclude-dir=data --exclude-dir=checkpoints \
        --exclude-dir='.pw-profile*' --exclude-dir=env --exclude-dir=scratch --exclude-dir=pg-stage --exclude-dir=venv-tools \
        "$P/logs" "$P/rollback" "$P/tools" "$P/baseline" "$P/releases" "$HOME/logs" "$HOME/VIN-Intelligence-Platform-Docs" "$HOME/vin-demand-lab" "$HOME/vin-oracle" 2>/dev/null | head -5)
[ -z "$hits" ] && ok "leak scan: $n distinct secret values searched in logs, notes, tools, baseline, releases and the three live trees: 0 hits" || bad "a secret value appears in: $hits"
echo "RESULT: P0.0 $([ $rc = 0 ] && echo PASS || echo FAIL)"; exit $rc
