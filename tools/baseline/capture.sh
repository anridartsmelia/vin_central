#!/usr/bin/env bash
# Baseline capture: freeze what the live demo returns today as the parity oracle for the whole project.
#
# RUNS ON THE HOST ONLY (refuses on any other OS). Read-mostly, not read-only: a few routes write live caches
# (/api/models?cards=true, /api/models/{id}, /api/ai/evidence); they are pre-warmed ONCE, off the measured path,
# and the data tree is listed and hashed before and after so the exact writes are recorded.
#
#   nice -n 10 ionice -c3 capture.sh --as-of 2026-10-20 [--out DIR] [--vins N] [--vin-step K] [--no-prewarm] [--pace S]
#
#   --as-of      REQUIRED. The explicit as_of passed to /api/vinprice* (it must be after the data end). Recorded in as_of.json.
#   --out        output directory (default ~/platform/baseline). Refuses to overwrite an existing capture.
#   --vins N     use the first N lines of vins100.txt (default all)
#   --vin-step K use every K-th VIN (a second capture uses 4 to stay near the lookup budget)
#   --no-prewarm skip the pre-warm (a recheck: the caches are already written)
#
# Concurrency 1: one request at a time under a flock. Throttled: --pace seconds after every request (default 1.5, x3 after a
# slow one). Guards: before the capture 15 rounds of probes (Demand Lab /api/health, VIN Oracle /api/health, the Nest API root,
# the Vite server) set a per-target limit of max(250 ms, 5 x p95); after every request the probes run again and TWO consecutive
# breaches (or MemAvailable under 12 GB, or a file named STOP in the output directory) end the capture at once. Exit 3 = stopped.
#
# Nothing here prints or stores a credential. The Oracle lookups read Postgres through the Oracle API; no paid API is called
# (/api/narrate and /api/analyst/break are only called when the live /api/health says no language-model key is configured).
set -u
set -o pipefail

die() { echo "capture.sh: $*" >&2; exit 2; }
[ "$(uname -s)" = Linux ] || die "refusing to run here: baseline capture runs on the GPU host only (ssh to 10.36.0.14 first)"
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

OUT="$HOME/platform/baseline"; ASOF=""; SNAP=""; NVINS=100000; VSTEP=1; PREWARM=1; PACE=1.5; OVERWRITE=0
ROUTES_FILE="$HERE/routes.tsv"; VINS_FILE="$HERE/vins100.txt"
while [ $# -gt 0 ]; do
  case "$1" in
    --as-of) ASOF="$2"; shift 2;;
    --snap-asof) SNAP="$2"; shift 2;;
    --out) OUT="$2"; shift 2;;
    --vins) NVINS="$2"; shift 2;;
    --vin-step) VSTEP="$2"; shift 2;;
    --no-prewarm) PREWARM=0; shift;;
    --pace) PACE="$2"; shift 2;;
    --overwrite) OVERWRITE=1; shift;;
    *) die "unknown argument $1";;
  esac
done
[[ "$ASOF" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "--as-of YYYY-MM-DD is required (the explicit baseline as_of)"

LAB=${LAB:-http://127.0.0.1:8099}; ORACLE=${ORACLE:-http://127.0.0.1:8110}
NEST=${NEST:-http://127.0.0.1:3001}; VITE=${VITE:-http://127.0.0.1:5190}
DATA_ROOT=${DATA_ROOT:-$HOME/vin-demand-lab/backend/data}
PY=${PY:-$HOME/vin-demand-lab/backend/.venv/bin/python}
PKG=${PKG:-$HOME/price-engine-package}
MARKER=$HOME/platform/.phase0-marker
CMP="python3 $HERE/compare.py"
export PYTHONDONTWRITEBYTECODE=1 GIT_OPTIONAL_LOCKS=0

mkdir -p "$HOME/platform/locks" "$HOME/platform/logs"
exec 9>"$HOME/platform/locks/baseline.lock"
flock -n 9 || die "another capture is running (concurrency 1)"
if [ -e "$OUT/as_of.json" ] && [ "$OVERWRITE" != 1 ]; then die "$OUT already holds a capture; use another --out (the baseline is never overwritten)"; fi
mkdir -p "$OUT"/{health,routes,vins100,git-status,src-sha256}
rm -f "$OUT/STOPPED"
LOG="$OUT/capture.log"; : > "$LOG"
CSV="$OUT/latency.csv"; echo "ts_utc,phase,kind,id,http,bytes,ttfb_ms,total_ms" > "$CSV"

ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }
log() { echo "$(ts) $*" | tee -a "$LOG"; }
ms() { awk -v t="${1:-0}" 'BEGIN{printf "%.1f", t*1000}'; }

# req KIND ID URL OUTFILE TIMEOUT PHASE   -> R_HTTP R_BYTES R_TTFB R_MS
req() {
  local kind=$1 id=$2 url=$3 outf=$4 to=$5 phase=$6 w
  [ "$outf" != /dev/null ] && : > "$outf"
  w=$(curl -sS -m "$to" -o "$outf" -w '%{http_code} %{size_download} %{time_starttransfer} %{time_total}' "$url" 2>/dev/null) || true
  set -- $w
  R_HTTP=${1:-000}; R_BYTES=${2:-0}; R_TTFB=$(ms "${3:-0}"); R_MS=$(ms "${4:-0}")
  echo "$(ts),$phase,$kind,$id,$R_HTTP,$R_BYTES,$R_TTFB,$R_MS" >> "$CSV"
}

PROBE_NAMES=(lab_health oracle_health nest_root vite_root)
PROBE_URLS=("$LAB/api/health" "$ORACLE/api/health" "$NEST/" "$VITE/")
declare -A THR
probe_round() {  # PHASE -> sets PROBE_BAD (names that breached or failed)
  local ph=$1 i; PROBE_BAD=""
  for i in 0 1 2 3; do
    req probe "${PROBE_NAMES[$i]}" "${PROBE_URLS[$i]}" /dev/null 15 "$ph"
    case "$R_HTTP" in 2*|404) ;; *) PROBE_BAD="$PROBE_BAD ${PROBE_NAMES[$i]}(http $R_HTTP)"; continue;; esac
    if [ -n "${THR[${PROBE_NAMES[$i]}]:-}" ] && awk -v a="$R_MS" -v b="${THR[${PROBE_NAMES[$i]}]}" 'BEGIN{exit !(a>b)}'; then
      PROBE_BAD="$PROBE_BAD ${PROBE_NAMES[$i]}(${R_MS}ms>${THR[${PROBE_NAMES[$i]}]})"
    fi
  done
}

FINALIZING=0; BREACHES=0; LAST_MS=0
abort() { echo "$1" > "$OUT/STOPPED"; log "ABORT: $1"; finalize; exit 3; }
guard() {
  [ -e "$OUT/STOP" ] && abort "STOP file present"
  local mem; mem=$(awk '/MemAvailable/{printf "%d",$2/1048576}' /proc/meminfo)
  [ "${mem:-99}" -lt 12 ] && abort "MemAvailable ${mem} GB is under 12 GB"
  probe_round during
  if [ -n "$PROBE_BAD" ]; then BREACHES=$((BREACHES+1)); log "latency breach $BREACHES:$PROBE_BAD"
    [ "$BREACHES" -ge 2 ] && abort "live latency degraded:$PROBE_BAD"
  else BREACHES=0; fi
}
pace() { if awk -v a="$LAST_MS" 'BEGIN{exit !(a>2000)}'; then sleep "$(awk -v p="$PACE" 'BEGIN{print p*3}')"; else sleep "$PACE"; fi; }

snap_rss() {
  { echo "# $(ts)"; free -m; echo; uptime; echo
    echo "# top 40 processes by RSS (KB); secret-looking values in command lines are redacted"
    ps -eo pid,ppid,rss,vsz,etimes,pcpu,args --sort=-rss 2>/dev/null | head -41 | cut -c1-230 \
      | sed -E 's/((KEY|TOKEN|PASSWORD|SECRET|DSN|PASS)[A-Za-z_]*=)[^ ]+/\1<redacted>/Ig; s/(--?(password|token|key|secret)[= ])[^ ]+/\1<redacted>/Ig'
  } > "$1"
}

finalize() {
  [ "$FINALIZING" = 1 ] && return; FINALIZING=1
  log "finalizing"
  local i
  for i in $(seq 1 12); do probe_round post; sleep 1; done
  snap_rss "$OUT/rss-after.txt"
  nice -n 10 ionice -c3 $CMP tree "$DATA_ROOT" "$OUT/data-tree-after.txt" | tee -a "$LOG"
  $CMP treediff "$OUT/data-tree-before.txt" "$OUT/data-tree-after.txt" "$OUT/data-tree-diff.txt" | tee -a "$LOG"
  $CMP latency "$CSV" "$OUT/latency-summary.json" > /dev/null
  $CMP latcheck "$CSV" > "$OUT/latcheck.txt"; echo "latcheck exit $?" >> "$OUT/latcheck.txt"; cat "$OUT/latcheck.txt" | tee -a "$LOG"
  find "$HOME/vin-demand-lab" "$HOME/vin-oracle" "$HOME/VIN-Intelligence-Platform-Docs" -newer "$MARKER" -type f \
       -not -path '*/node_modules/*' -not -path '*/__pycache__/*' -not -path '*/.git/*' -printf '%TY-%Tm-%Td %TH:%TM  %s  %p\n' 2>/dev/null | sort > "$OUT/live-newer-than-marker.txt"
  $CMP summary "$OUT" > "$OUT/summary.json"
  jq --arg f "$(ts)" --arg s "$( [ -e "$OUT/STOPPED" ] && cat "$OUT/STOPPED" || echo none)" '. + {finished_at:$f, stopped:$s}' "$OUT/as_of.json" > "$OUT/.as_of.tmp" && mv "$OUT/.as_of.tmp" "$OUT/as_of.json"
  log "done"
}

# ------------------------------------------------------------------ start
log "capture start: out=$OUT as_of=$ASOF host=$(hostname) pace=${PACE}s prewarm=$PREWARM"
[ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$LAB/api/health")" = 200 ] || die "Demand Lab API $LAB is not answering"
META=$(curl -s -m 30 "$LAB/api/meta"); VPM=$(curl -s -m 30 "$LAB/api/vinprice/meta")
[ -n "$SNAP" ] || SNAP=$(echo "$META" | jq -r '.asof')
[[ "$SNAP" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "could not read the snapshot as-of from $LAB/api/meta"
NARR=$(curl -s -m 10 "$LAB/api/health" | jq -r '.narrator.available')
jq -n --arg asof "$ASOF" --arg snap "$SNAP" --arg start "$(ts)" --arg host "$(hostname)" \
      --arg snapid "$(echo "$META" | jq -r '.snapshot')" --arg central "$(echo "$VPM" | jq -r '.inputs.central')" \
      --arg derived "$(echo "$VPM" | jq -r '.inputs.derived')" --arg narr "$NARR" --argjson pace "$PACE" --argjson prewarm "$PREWARM" \
  '{explicit_as_of_vinprice: $asof, snapshot_asof_legacy_routes: $snap, snapshot: $snapid, derived: $derived, central: $central,
    narrator_available_at_start: $narr, started_at: $start, host: $host, pace_s: $pace, prewarm: $prewarm,
    why: "estimate._as_of uses pd.Timestamp.now() when as_of is empty, so every call carries an explicit as_of; legacy routes default to the snapshot as-of, passed explicitly here"}' > "$OUT/as_of.json"

ss -ltnp > "$OUT/ports.txt" 2>&1; { echo "# ss -ltn"; ss -ltn; } >> "$OUT/ports.txt"
snap_rss "$OUT/rss.txt"

# health/*.json: what each live service says about itself right now
health_entry() {  # NAME URL
  local tmp="$OUT/.h.tmp"
  req health "$1" "$2" "$tmp" 30 health
  if jq -e . "$tmp" >/dev/null 2>&1; then
    jq -n --arg name "$1" --arg url "$2" --arg http "$R_HTTP" --arg ms "$R_MS" --slurpfile b "$tmp" '{name:$name,url:$url,http:$http,ms:$ms,body:$b[0]}' > "$OUT/health/$1.json"
  else
    jq -n --arg name "$1" --arg url "$2" --arg http "$R_HTTP" --arg ms "$R_MS" --arg bytes "$R_BYTES" --arg sha "$(sha256sum "$tmp" | cut -d' ' -f1)" \
       '{name:$name,url:$url,http:$http,ms:$ms,body_bytes:$bytes,body_sha256:$sha,note:"not JSON"}' > "$OUT/health/$1.json"
  fi
  rm -f "$tmp"
}
health_entry lab_health "$LAB/api/health"; health_entry oracle_health "$ORACLE/api/health"
health_entry nest_root "$NEST/"; health_entry vite_root "$VITE/"; health_entry monitor_root "http://127.0.0.1:8600/"

# git status and source hashes per repo (read only; optional locks off so no index is refreshed in a live tree)
for r in vin-demand-lab vin-oracle VIN-Intelligence-Platform-Docs; do
  if [ -d "$HOME/$r/.git" ]; then
    { echo "# host mirror $HOME/$r at $(ts)"; echo "HEAD $(git --no-optional-locks -C "$HOME/$r" rev-parse HEAD 2>&1)"
      git --no-optional-locks -C "$HOME/$r" status --porcelain=v1 --branch 2>&1; } > "$OUT/git-status/host-$r.txt"
  else echo "no .git in the host mirror $HOME/$r" > "$OUT/git-status/host-$r.txt"; fi
  nice -n 10 ionice -c3 $CMP srcsum "$HOME/$r" "$OUT/src-sha256/$r.txt" | tee -a "$LOG"
done

# latency before: 15 rounds of probes
log "latency probes before (15 rounds)"
for i in $(seq 1 15); do probe_round pre; sleep 1; done
while IFS=$'\t' read -r name thr; do THR[$name]=$thr; done < <($CMP thresholds "$CSV")
log "probe limits ms: $(for k in "${!THR[@]}"; do echo -n "$k=${THR[$k]} "; done)"

# data tree before
nice -n 10 ionice -c3 $CMP tree "$DATA_ROOT" "$OUT/data-tree-before.txt" | tee -a "$LOG"

# pre-warm of the writing routes, once
if [ "$PREWARM" = 1 ]; then
  log "pre-warm (once): routes of class warm"
  while IFS=$'\t' read -r id det cls path <&3; do
    [[ -z "$id" || "$id" == \#* || "$cls" != warm ]] && continue
    path=${path//\{SNAP\}/$SNAP}; path=${path//\{ASOF\}/$ASOF}
    req route "$id" "$LAB$path" /dev/null 300 prewarm; log "prewarm $id http=$R_HTTP ${R_MS}ms"
    guard; sleep 5
  done 3< "$ROUTES_FILE"
  snap_rss "$OUT/rss-after-prewarm.txt"
fi

# the routes
IDX="$OUT/routes/_index.tsv"; printf '# id\tdet\tclass\thttp\tbytes\traw_sha256\tcanon_sha256\tms\tpath\n' > "$IDX"
log "capturing routes"
while IFS=$'\t' read -r id det cls path <&3; do
  [[ -z "$id" || "$id" == \#* ]] && continue
  path=${path//\{SNAP\}/$SNAP}; path=${path//\{ASOF\}/$ASOF}
  if [ "$cls" = paid ] && [ "$NARR" != false ]; then
    log "SKIP $id: a language-model key may be configured (narrator.available=$NARR); not calling a paid route"
    printf '%s\t%s\t%s\tSKIP\t0\t-\t-\t0\t%s\n' "$id" "$det" "$cls" "$path" >> "$IDX"; continue
  fi
  f="$OUT/routes/$id.json"
  req route "$id" "$LAB$path" "$f" 300 during
  raw=$(sha256sum "$f" | cut -d' ' -f1); canon=$($CMP canon "$f" "$id")
  echo "$raw  $id.json" > "$OUT/routes/$id.sha256"; echo "$canon  $id.json" > "$OUT/routes/$id.canon.sha256"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "$det" "$cls" "$R_HTTP" "$R_BYTES" "$raw" "$canon" "$R_MS" "$path" >> "$IDX"
  log "route $id http=$R_HTTP bytes=$R_BYTES ${R_MS}ms"; LAST_MS=$R_MS
  guard; pace
done 3< "$ROUTES_FILE"

# golden Camry from what was just captured (no HTTP; reads the package CSV)
log "golden Camry"
( cd "$OUT" && nice -n 10 "$PY" "$HERE/golden.py" "$OUT" "$PKG" ) 2>&1 | tee -a "$LOG"

# the VIN set, through the Lab path with the explicit as_of
VIDX="$OUT/vins100/_index.tsv"; printf '# vin\tdet\tclass\thttp\tbytes\traw_sha256\tcanon_sha256\tms\tpath\n' > "$VIDX"
log "capturing VINs (every ${VSTEP}th, at most $NVINS)"
n=0; k=0
while read -r vin <&4; do
  [[ -z "$vin" || "$vin" == \#* ]] && continue
  k=$((k+1)); [ $(( (k-1) % VSTEP )) -ne 0 ] && continue
  n=$((n+1)); [ "$n" -gt "$NVINS" ] && break
  path="/api/vinprice?vin=$vin&as_of=$ASOF&lang=en"; f="$OUT/vins100/$vin.json"
  req vin "$vin" "$LAB$path" "$f" 120 during
  raw=$(sha256sum "$f" | cut -d' ' -f1); canon=$($CMP canon "$f")
  echo "$raw  $vin.json" > "$OUT/vins100/$vin.sha256"
  printf '%s\tyes\tvin\t%s\t%s\t%s\t%s\t%s\t%s\n' "$vin" "$R_HTTP" "$R_BYTES" "$raw" "$canon" "$R_MS" "$path" >> "$VIDX"
  [ $((n % 10)) -eq 0 ] && log "vin $n done (last http=$R_HTTP ${R_MS}ms)"; LAST_MS=$R_MS
  guard; pace
done 4< "$VINS_FILE"

finalize
exit 0
