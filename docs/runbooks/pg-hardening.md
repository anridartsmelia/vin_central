# Runbook: hardening the live PostgreSQL cluster (rehearsed in P1.7, executed in P6.1)

Status: rehearsed on a scratch copy that starts from a copy of the live `pg_hba.conf` (re-run after the Phase 1 review, 15 checks pass, results
below unchanged by the correction); NOT yet executed anywhere real. Written for the person who runs P6.1.
Owner of the rehearsal tool: `tools/pg-rehearsal/`. Re-run it any time with `tools/ci-host.sh P1.7` (about 2 minutes, nothing live is contacted).

This file holds key and role NAMES only. Never write a password into it, into a ticket, or into chat.

## 1. What changes, and what it breaks

The live cluster today, from its own `pg_hba.conf` (read-only, 2026-10-20; the active lines are in `tools/pg-rehearsal/hba-live.conf`):

```
  local        all          all                  trust
  host         all          all   127.0.0.1/32   scram-sha-256        TCP already needs the password
  host         all          all   ::1/128        scram-sha-256
  local        replication  all                  trust                (and host replication lines, scram)
```

So only the unix socket (`/tmp`) is trust. The earlier text of this runbook, and the first version of the rehearsal, assumed trust on TCP as
well; that was wrong and is corrected here (Phase 1 review). The other facts are unchanged: one shared owner role `vin` whose password is
committed in the Oracle source (and is 3 characters long, see finding 1), the unix socket in `/tmp`, no WAL archiving. What P6.1 changes:

```
  0  rotate the password of 'vin' FIRST (finding 1): it needs neither the hba nor the socket work and is the biggest single exposure
  1  the superuser gets a password              (before anything else, or the next step locks everyone out)
  2  pg_hba.conf: scram-sha-256 on 'local' too (TCP is scram already); the replication lines go      (reload, no restart)
  3  passwords of vin, vin_core, vin_models, vin_batch, vin_backup, postgres rotated   (ALTER ROLE, no restart)
  4  ONE restart: unix_socket_directories moves to a 0700 folder, archive_mode = on, password_encryption = scram-sha-256
  5  every client and tool is pointed at the new password and the new socket directory
```

What the rehearsal measured, step by step (scratch cluster restored from the live dump, 29 tables, 7,931 vehicles; "old" = clients as
deployed today, "new" = clients carrying the new passwords):

```
  state                          old Oracle  old Nest   old py   psql -h /tmp   old backup   NEW clients (all)
                                 (default DSN) (old env) (old env) -U vin, no pw  tool pattern
  S0  live hba (local trust, TCP  ok          ok         ok       ok             ok           n/a
      scram), socket /tmp
  S1  hba hardened (reload only)  ok *        ok         ok       FAIL no pw     FAIL auth    ok (TCP, socket, backup)
  S2  + rotation                  FAIL auth   FAIL 500   FAIL     FAIL           FAIL         (need the new env)
  S3  + the one restart           FAIL auth   FAIL 500   FAIL     FAIL no socket FAIL no sock (need the new env)
  S4  new env, new socket dir     FAIL auth   n/a        n/a      FAIL no socket FAIL no sock ok: Nest as vin_core,
                                                                                               Python as vin_models and
                                                                                               vin_batch (TCP and socket),
                                                                                               superuser, backup as vin_backup
  R   rollback                    ok          n/a        n/a      ok             ok           n/a
  * see finding 1
```

Findings that decide how P6.1 is run:

1. The password of the live role `vin` is the committed default of the old Oracle (the rehearsal's Oracle probe connects with the committed
   default DSN against the restored live verifier, and so does the live Oracle). It is 3 characters long (length only was checked, on
   2026-10-20; no value was printed), it is a SCRAM verifier, and the live hba requires scram on TCP, so every process on the host that can
   open 127.0.0.1:5432 can guess it in a handful of tries, and `vin` owns every table. Hardening the hba does not help (S1: still works);
   only rotation does (S2: `password authentication failed`). So rotation is the FIRST P6.1 action and does not wait for the hba or the socket
   work; it waits only for the old stack to be stopped or re-pointed, because the old Oracle, the old Nest `.env`, the dealers exporter and
   the scrapers all carry the old password. If the host's exposure (the tunnels) makes that too long to wait, the user may decide to
   rotate earlier and accept that the live Oracle stops; that decision is not taken here.
2. The restored `postgres` superuser has NO password (restored from the live globals). Applying the hardened hba before setting one locks the
   superuser out of both the socket and TCP (drill L). Recovery needs no password: as the OS user, put the previous `pg_hba.conf` back and
   `pg_ctl reload` (1 s). That is also the rollback path.
3. A rotation does not wait for a restart. In S2, seconds after `ALTER ROLE`, the running Nest answered 500 on `/api/health/ready`: a pooled
   connection that is recycled reconnects with the old password. Every service must be restarted with its new env right after rotation.
4. The unix socket moving out of `/tmp` breaks everything that names `/tmp` explicitly (see section 4). TCP clients are unaffected by the move.
5. The restart is short on a database this size (0.3 s on the scratch copy); on the live cluster expect a few seconds plus the checkpoint.
6. After rotation, every session already open keeps working until it closes; a password change does not terminate sessions. The restart in
   step 4 closes them all.

## 2. Preconditions (step 0)

```
  [ ] The old stack is stopped: old Oracle (:8110), old Python (:8099), old Nest (:3001), the scrapers and any script that connects as 'vin'.
      (P6.1 stops them first. The rehearsal shows nothing of them survives the rotation.)
  [ ] A fresh verified backup: tools/backup/pg-backup.sh then restore-test.sh PASS. Keep the globals dump: it holds the old 'vin' verifier,
      which is the rollback of the rotation.
  [ ] READ the live configuration again and diff it against tools/pg-rehearsal/hba-live.conf (a copy of the live pg_hba.conf as read on
      2026-10-20): pg_hba.conf, SHOW unix_socket_directories, SHOW password_encryption, SHOW listen_addresses, SHOW archive_mode, and
      SELECT rolname, rolcanlogin FROM pg_roles (every login role: the hardened hba and a later CONNECT revoke must not lock one out).
      The rehearsal uses: local trust, host 127.0.0.1 and ::1 scram-sha-256, replication lines the same, socket /tmp, listen 127.0.0.1.
      Any other rule (a host line for another address, a per-database line) must be reasoned about before the file is replaced. The
      replication lines are dropped by the hardened file: confirm nothing replicates (pg_stat_replication is empty, no standby).
  [ ] P5.0 is done: roles vin_core, vin_models, vin_batch, vin_backup exist (deploy/db/bootstrap/roles.sql), with passwords.
  [ ] New password files exist on the host, mode 600, directory 700, generated straight into the file:
        openssl rand -hex 16   (one per role: postgres, vin, vin_core, vin_models, vin_batch, vin_backup)
      Env files of each service carry the new DSN: DATABASE_URL (vin_core), DATABASE_URL_MODELS, DATABASE_URL_BATCH, and the dealers env file
      (role vin until table ownership moves). A mode-600 pgpass file for the tools, with a line for each of host localhost (this also matches
      the unix socket), 127.0.0.1 and the new socket directory.
  [ ] Copies of the files that will change, for the rollback:  pg_hba.conf  postgresql.conf  (cp -p into a dated folder).
```

## 3. Procedure (P6.1)

Every command that carries a password reads it from the mode-600 file into a variable and sends it on a pipe or in the environment of one
child. Passwords are never typed on a command line. Before an `ALTER ROLE`, the session switches off every server-log path that could copy
the statement (log_statement, log_min_error_statement, log_min_duration_statement), exactly as `tools/stage/pg-stage.sh passwords` and
`tools/pg-rehearsal/lib.sh set_role_pw` do.

```
  0  rotate 'vin'                  ALTER ROLE vin WITH PASSWORD <from file>; then restart whatever carries it (old Nest, exporter, scrapers) with the
                                  new value, and retire the old Oracle (its committed default DSN stops working, which is the point)
  1  superuser password FIRST     ALTER ROLE postgres WITH PASSWORD <from file>        (over the unix socket, which is trust today; the superuser has no
                                  password yet, so TCP would refuse it. Run it with psql -h /tmp -U postgres)
  2  hardened hba, reload         cp tools/pg-rehearsal/hba-hardened.conf <data>/pg_hba.conf ; pg_ctl reload
                                  check: SELECT count(*) FROM pg_hba_file_rules WHERE auth_method <> 'scram-sha-256' OR error IS NOT NULL  -> 0
  3  rotate                       ALTER ROLE vin / vin_core / vin_models / vin_batch / vin_backup / postgres  (postgres last; reconnect with it)
  4  the one restart              postgresql.conf: unix_socket_directories = '<0700 folder>', unix_socket_permissions = 0700,
                                  password_encryption = scram-sha-256, archive_mode = on, archive_command = <the agreed one>
                                  pg_ctl restart -m fast -w
  5  tools and services           backup lib: LIVE_PGHOST=<new folder>, DUMP_USER=vin_backup, PGPASSFILE=<pgpass> (see section 4)
                                  start the new Nest and the Python services with their new env files
  6  verify                       section 5
```

The order inside 1 to 3 matters: password, then hba, then rotation. The reverse locks you out (finding 2) or leaves the stack open (finding 1).

## 4. Everything that names the old way (found in this repository)

```
  tools/backup/lib.sh            LIVE_PGHOST defaults to /tmp; DUMP_USER defaults to vin; GLOBALS_USER postgres; no password support
                                 beyond libpq's own: the rehearsal ran the REAL pg-backup.sh unchanged with only environment variables:
                                   LIVE_PGHOST=<new folder>  DUMP_USER=vin_backup  GLOBALS_USER=postgres  PGPASSFILE=<mode-600 pgpass>
                                 and the dump it wrote restored identically (29 tables). So P6.1 needs the cron fragment to export those four,
                                 not a script change. (tools/backup is P0.1's; the change of defaults is a request to its owner.)
  tools/backup/restore-test.sh   its "live" session uses the same variables (DUMP_USER, LIVE_PGHOST) plus CREATE DATABASE ... OWNER $DUMP_USER on its
                                 own scratch cluster. Not rehearsed with DUMP_USER=vin_backup (it also needs port 5433, which this tool uses): run it once
                                 after P6.1 step 5 and read the result.
  tools/hygiene/*.sql, WINDOW-RUNBOOK.md   psql -h /tmp -U vin: obsolete after step 4 (and the window runbook is a P0 artefact)
  vinoracle/sources.py           the committed default DSN (host localhost, port 5432, user vin): retired with the Oracle (P6.1 step "retire the old")
  the old Nest (apps/backend)    reads DATABASE_URL; it must not be started again after the rotation (it holds the old password in its env)
  anything not in this repository that connects as vin: the old dealers exporter (stage env file dealers-owner.env carries the stage role),
                                 any ad-hoc psql in someone's history. `SELECT usename, application_name, client_addr FROM pg_stat_activity`
                                 before step 3 lists who is connected right now.
```

## 5. Verification after P6.1 (all of these passed in the rehearsal)

```
  [ ] SELECT ... FROM pg_hba_file_rules: every rule scram-sha-256, no trust, peer, md5 or password, no error row
  [ ] psql without a password is refused on the socket and on TCP ("no password supplied")
  [ ] ls -ld <socket folder> shows drwx------ ; nothing left in /tmp/.s.PGSQL.5432*
  [ ] ss -ltn: the cluster listens on 127.0.0.1 only
  [ ] rotated roles hold SCRAM verifiers: SELECT rolname FROM pg_authid WHERE rolpassword IS NULL OR rolpassword NOT LIKE 'SCRAM-SHA-256$%'  (none of the six)
  [ ] Nest (vin_core) GET /api/health/ready 200; Python clients connect as vin_models and vin_batch over TCP and the socket; vin_models and vin_batch
      are refused SELECT on users (and on spend_events and ai_assessments)
  [ ] the superuser backup path: pg-backup.sh with the four variables of section 4 prints OK; restore the dump into a throwaway database and compare the
      manifest: IDENTICAL
  [ ] WAL archiving: SELECT pg_switch_wal(); the archive folder gets a segment; pg_stat_archiver.failed_count = 0
  [ ] grep -c for each new password in the server log and in the service logs: 0
  [ ] the old Oracle (if anyone starts it by mistake) fails with "password authentication failed"
```

## 6. Rollback

Stop the new services, then as the OS user:

```
  cp -p <saved>/pg_hba.conf <data>/pg_hba.conf ; cp -p <saved>/postgresql.conf <data>/postgresql.conf
  pg_ctl restart -m fast -w                 (the socket moves back to /tmp; one more restart)
  ALTER ROLE vin PASSWORD '<old verifier>'  taken from the globals dump line "ALTER ROLE vin WITH ... PASSWORD '...'" (never printed)
```

A reload alone is enough if only the hba was changed (step 2), and recovers in about a second without any password. Rehearsed: 0.4 s for the
whole rollback on the scratch copy, the old clients worked again and the `vin` verifier was byte-identical to the saved one (compared by md5, not shown).
Over the unix socket (still trust after a rollback of the hba) the old clients work whatever the password is; over TCP they need the password, so
putting the `vin` verifier back is what makes the old Oracle and the old Nest connect again, and a later hardening attempt then finds the state it started
from. Rotating again is the same procedure.

## 7. What the rehearsal did NOT prove (read before relying on it)

```
  - The "before" hba is a copy of the live file's active lines, read on 2026-10-20 (the first version of the rehearsal assumed trust on TCP and was
    wrong). Role attributes and the other live settings (socket directory, password_encryption, archive settings) were still not read:
    the rehearsal sets its own. Step 0 of section 2 re-reads all of it.
  - The old Oracle was not started as a web app. Its startup hook (estimate.warm_async) loads or refits demand-lab models, and the demandlab library
    in its venv resolves its data directory inside the LIVE tree (the P1.4 hazard). The probe runs the Oracle's own database code (sources.health(),
    from a copy of the live source, identical sha256) with its committed default DSN, only the port changed to the scratch 5433.
  - The new services are stand-ins that exist today: the Phase-0 Nest build (role vin_core) and Python clients using the Oracle venv's psycopg as
    vin_models and vin_batch. The platform-db runner, the merged Python app, workers and gateway do not exist yet. Re-run `tools/ci-host.sh P1.7`
    when they do, and add a probe for each (tools/pg-rehearsal/rehearse.sh, matrix_new).
  - The grants are a minimal stand-in (tools/pg-rehearsal/roles-rehearsal.sql), not P1.1's deploy/db/bootstrap/roles.sql. Authentication is what was
    rehearsed, not the grant model.
  - The cluster is 20 MB; restart and checkpoint times on the live cluster will be longer. No client-side connection pooler other than the Nest pool was tested.
  - Kubernetes (managed Postgres, Vault-built images) is a different procedure: there DevOps owns the cluster and this runbook is only a requirements list.
```
