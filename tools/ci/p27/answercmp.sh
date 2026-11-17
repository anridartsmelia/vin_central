#!/usr/bin/env bash
# tools/ci/p27/answercmp.sh - Phase 2 review (finding 9): the fold-in's /m/vin answers (saved by tools/ci/p27/answers.sh) against the OLD Oracle's own code run in-process
# on the stage copy of vin-central (apps/models/tests/vin/answercmp.py). HOST ONLY.
#   answercmp.sh ANSWERS_DIR [--limit N]
# The old code is the staged copy of the live Oracle (~/platform/releases/p14/oracle/backend, byte-identical to ~/vin-oracle: tools/ci/models.sh verify), imported and run IN-PROCESS
# against the STAGE database through the read-only role vin_backup, on the staged UNMODIFIED library and the stage data root. It never speaks HTTP, never touches the live cluster
# (the script refuses a DSN whose port is not 5434) and never calls the live Oracle. The DSN travels in the environment only; nothing is printed. One heavy process: run it
# with the memory guard up and no other heavy job.
SCRIPT=p27-answercmp
. "${PLATFORM_STAGE_LIB:-$HOME/platform/tools/stage/lib.sh}"
P=$PLATFORM
LABEL=${P27_LABEL:-p27}
SRC=$P/releases/$LABEL/platform/apps/models
LAB=${P27_LAB:-$P/releases/${P14_LABEL:-p14}/lab/backend}
ORA=${P27_ORACLE:-$P/releases/${P14_LABEL:-p14}/oracle/backend}
PY=$P/venv-models/bin/python
OUT=$LOGS/p27
ANS=${1:?answers directory}; shift
mkdir -p "$OUT"
[ -d "$SRC/tests/vin" ] || die "no release at $SRC"
[ -d "$ORA/vinoracle" ] || die "no staged Oracle copy at $ORA (tools/ci/models.sh stage-lab)"
[ -d "$ANS" ] || die "no answers directory $ANS"
can_start=$STAGE_TOOLS_DIR/can-start.sh
"$can_start" || die "the start gate refused (memory or watchdog)"
models_dsn=$(envget "$ENVDIR/stage-models.env" DATABASE_URL_MODELS) || exit 2
backup_pw=$(envget "$ENVDIR/stage-pg.env" STAGE_PG_VIN_BACKUP_PASSWORD) || exit 2
[ -n "$models_dsn" ] && [ -n "$backup_pw" ] || die "a DSN or password is empty in the stage env files"
ref_dsn=$(MD=$models_dsn BP=$backup_pw "$PY" -c 'import os; from psycopg.conninfo import make_conninfo; print(make_conninfo(os.environ["MD"], user="vin_backup", password=os.environ["BP"]))') || die "could not build the reference DSN"
backup_pw=""; models_dsn=""
(
  for v in $(compgen -e); do case $v in PATH|HOME|LANG|LC_ALL|USER|TMPDIR) ;; *) unset "$v" 2>/dev/null;; esac; done
  export LANG=C LC_ALL=C PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$LAB:$SRC" DEMAND_LAB_HOME="$LAB" ORACLE_BACKEND="$ORA" DATA_ROOT="$P/data"
  export VIN_CENTRAL_HOME="$P/run/no-vin-central" VINCENTRAL_ENV="$P/run/no-vin-central/absent.env" VIN_ORACLE_URL=http://127.0.0.1:9 VINPRICE_WARM=0 VIN_STAGE=1 VIN_PLATFORM_ROLE=batch
  export PRICE_ENGINE_PACKAGE="${PRICE_ENGINE_PACKAGE:-$HOME/price-engine-package}"
  export DSN_ORACLE_REF="$ref_dsn"
  cd "$SRC" && exec nice -n 10 taskset -c 8-39 "$PY" -m tests.vin.answercmp --answers "$ANS" --out "$OUT/answercmp.txt" "$@"
)
rc=$?
ref_dsn=""
exit $rc
