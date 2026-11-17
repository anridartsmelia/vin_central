# Window runbook: P0.3 (account and secret hygiene) and P0.2 (exposure closure)

Status: **PREPARED, NOT APPLIED.** Nothing in this file has been run against the live demo. Everything it needs is built and
tested on the host in a scratch area (section 0). The live API, monitor, dist, `.env` files and database are exactly as they were.

Two things need the user's decision before anyone runs section 3 or section 5: **D1** (the 2-minute restart window) and **D2**
(the dev and demo accounts). Section 1 lists what to decide.

All commands run on the GPU host over ssh (`ssh -o BatchMode=yes $VIN_HOST`) unless a line says "laptop".
Nothing is run on the laptop except `curl` and `ssh`. Secrets are never typed or printed: the commands below read values from
files into shell variables only where a login has to be tested, and print HTTP codes.

---

## 0. What is already prepared on the host (non-live)

| What | Where | Fact |
| --- | --- | --- |
| New API build (P0.3 + P0.2 patches), built from the laptop source | `~/platform/scratch/api-build/dist` | 349 files, manifest `~/platform/scratch/api-build.dist.sha256` |
| Source equality | laptop `apps/backend` vs the live mirror | 123 source files, **identical** (sha256, measured today) |
| Difference from the live `dist` | `~/platform/scratch/api-build.vs-live-dist.txt` | only `auth/auth.module.js`, `auth/jwt.strategy.{js,d.ts}`, `main.js`, `workers/worker-jobs.controller.{js,d.ts}`, `tsconfig.build.tsbuildinfo` and their `.map` files |
| Start scripts with the loopback flags | `~/platform/tools/hygiene/host-scripts/start_all.sh.p02`, `start_monitor.sh.p02` | `start_all.sh`: `env HOST=127.0.0.1 node dist/main.js`; `start_monitor.sh`: `--host 127.0.0.1`. Originals' sha256 in `ORIGINALS.sha256` in the same folder. |
| Scripts used below | `~/platform/tools/hygiene/` (`deactivate-dev-users.sql`, `reactivate-dev-users.sql`, `presenter-logins.js`, `chmod-env.sh`, `set-env-secret.sh`, `scratch-api-test.sh`) and `~/platform/tools/probe-exposure.sh` | copies of the laptop files |
| Added by the Phase 0a review (all tested on the host in scratch copies) | `~/platform/tools/hygiene/window-files.sh` (`save`, `install`, `restore`, `allow`, `disallow`), `live-build-check.sh` (source and dist agree), `check-jwt-secret.js` (the new build's own secret check on the value the API would see); `~/platform/tools/watchdog/install-p08.sh` and `rollback-p08.sh`; the manifests `~/platform/scratch/api-build.src.{old,new}.sha256` | the window now installs the five patched **source** files with the dist (a later `restart.sh` rebuilds the patched code, not the old), re-checks the JWT secret on the day before anything is stopped, names its live writes in `~/platform/run/live-allow.txt` for the gate, and restarts the watchdog (W5b) |
| Verification that was run | `~/platform/logs/p03-scratch-test.log` (exit file `p03-scratch-test.exit` = 0) | **59 checks passed, 0 failed**, against a throwaway Postgres on 127.0.0.1:5433 holding a restored copy of today's dump, and the built API on spare ports 3195 to 3198 |
| "Before" exposure measurement | `~/platform/exposure/before-p02-*/` and `laptop-probe-before-p02.tsv` | listening beyond loopback: `0.0.0.0:8600` (monitor) and `*:3001` (Nest). Both answer on 10.36.0.14 and on the second interface 16.1.15.2. From the laptop all five probe ports (3001, 8600, 5190, 3101, 8199) time out, so a firewall already drops them on that path; loopback binding is still the control the plan relies on. |

What the 59 checks cover: the API refuses to boot with `JWT_SECRET` unset, blank or equal to the old published default (non-zero exit,
message names the key, nothing listens); with `HOST=127.0.0.1` it listens on `127.0.0.1` only and connections to 10.36.0.14 and
16.1.15.2 are refused; with `HOST` unset it still listens on all interfaces (the Kubernetes image is unaffected); `http://localhost:PORT`
(the Vite proxy target) still reaches a 127.0.0.1-only listener under Node 22; login works for a stage user; the old dev logins work
before `deactivate-dev-users.sql`, return 401 after it, and an open session of theirs is cut within 12 s; the SQL refuses when no other
superadmin would remain; the worker token compare accepts only the exact token and an unset `WORKER_TOKEN` keeps the worker routes closed;
`presenter-logins.js` dry run, apply (files mode 600, passwords not printed), and rollback (users table byte-identical); the seed script
refuses without `APP_ENV=local`, on the host, over ssh and for a non-local database.

Not tested, on purpose: booting the new build against the **live** `.env` and database. A second Nest instance on the live database would
start the live schedulers (collection, discovery, worker jobs). The `.env` preflight in section 2.2 and `check-jwt-secret.js` in W0 (the new build's own secret check, run on the value the API would see) replace that test.

---

## 1. Decisions and facts the user needs first

1. **D1, the window.** Choose a time that is **not within a minute of the top of an hour** (the API runs "Scheduled discovery scan" at :00
   and a restart during it leaves a job to be dead-lettered on boot) and when nobody is mid-lookup. API down about 20 to 30 seconds, monitor
   about 6 seconds. Training and GPU jobs are not touched. Vite servers keep running.
2. **D2 is not free.** `dev.admin@local.test` last logged in **today (2026-10-20 08:04 UTC)**; `dev.superadmin@local.test` and
   `dev.expert@local.test` on 2026-10-01. Someone is using `dev.admin`. Confirm who, give them a presenter login (section 5), then deactivate.
   Deactivation is reversible and takes effect within about 10 seconds with no restart.
3. **The new API refuses to start without a real `JWT_SECRET`.** If the live `.env` has none, or holds the old default, the window would
   turn into an outage. Section 2.2 checks this with counts only. If it fails, fix it first (`set-env-secret.sh`; note it logs everyone out).
4. **D19:** tell the other session (the one editing `vinprice/targets/new.py`) that live syncs are now refused without `ALLOW_LIVE_SYNC=1`.
5. The password of `admin@demo.com` and `expert@demo.com` changes in section 5. If the presenters have those memorised, tell them first.
6. The key fragment from the audit transcript is not identified (see `ROTATION-LIST.md` section 0). Say which provider it belongs to.

---

## 2. Before the window (no effect on the demo; any time, in one ssh session)

### 2.1 A fresh backup of the database, verified

```
export PATH=~/envs/apps/bin:$PATH
BACKUP_ECHO=1 nice -n 10 ionice -c3 bash ~/platform/tools/backup/pg-backup.sh
tail -n 3 ~/backups/backup.log          # expect an OK line for pg-backup, no FAIL
```
Rollback: none needed (adds files under `~/backups`). The last monthly restore test result is `~/backups/restore-tests/*.report.txt`.

### 2.2 Preflight on the live `.env` (counts only, no value is shown)

Run this ahead of time, and **again in W0 on the day** together with `check-jwt-secret.js` (which runs the new build's own secret check on the
value the API would actually see): the API is killed in W2, so a secret problem found only after that would leave the demo down.

```
E=~/VIN-Intelligence-Platform-Docs/apps/backend/.env
echo "JWT_SECRET present and non-empty      (expect 1): $(grep -c '^JWT_SECRET=.\+' $E)"
echo "JWT_SECRET is the old default         (expect 0): $(grep -cE "^JWT_SECRET=[\"']?dev-only-change-me[\"']?[[:space:]]*\$" $E)"
echo "JWT_SECRET only quotes or spaces      (expect 0): $(grep -cE "^JWT_SECRET=[\"' ]*\$" $E)"
echo "WORKER_TOKEN present and non-empty    (expect 1): $(grep -c '^WORKER_TOKEN=.\+' $E)"
echo "HOST line in .env                     (expect 0): $(grep -c '^HOST=' $E)"
pid=$(ss -ltnpH | awk '$4 ~ /:3001$/' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)
echo "JWT_SECRET in the API process env     (expect 0): $(tr '\0' '\n' < /proc/$pid/environ | grep -c '^JWT_SECRET=')"
export PATH=~/envs/apps/bin:$PATH
psql -h /tmp -U vin -d vin_central -X -A -c "SELECT 'running gathering jobs (expect 0)', count(*) FROM gathering_jobs WHERE status='running'" \
  -c "SELECT 'running scrape jobs (expect 0)', count(*) FROM scrape_jobs WHERE status='running'"
```
If the first line is not 1 or the second or third is not 0: **stop**. Run
`bash ~/platform/tools/hygiene/set-env-secret.sh $E JWT_SECRET 48` (backs the file up first, prints no value), and know that every user is
logged out at the restart. The `WORKER_TOKEN` line only matters for the scrapers; if it is 0 the worker routes stay closed (401), as before.
Rollback: copy the backup named in the script's output back over `.env`.

### 2.3 `.env` file modes

```
bash ~/platform/tools/hygiene/chmod-env.sh            # dry run: lists modes. Today: 3 files are 644
bash ~/platform/tools/hygiene/chmod-env.sh --apply    # chmod 600, lists again, exit 0 when none is left
```
Changes permissions only, never reads a file, no restart needed (services read `.env` at start; the owner is the same user).
Today's list: `apps/backend/.env`, `apps/scrapers/.env`, `sandbox/vin_lab/.env` (644); `vin-demand-lab/backend/.env` is already 600.
Rollback: `while read m f; do chmod "$m" "$f"; done < ~/platform/rollback/P0.3.env-modes.before`

### 2.4 Optional: browser profiles hold login cookies

`apps/scrapers/.pw-profile*` are 755 and `~/scraper-profiles` is 775. Not required by the plan; recommended:
`chmod -R go-rwx ~/scraper-profiles ~/VIN-Intelligence-Platform-Docs/apps/scrapers/.pw-profile*`. A running scraper keeps working
(same owner). Rollback: `chmod -R g+rX,o+rX` on the same paths. It is a live change, so it is the user's call.

### 2.5 Check that the staged build is still the tested one, and that the live source and dist agree

```
B=~/VIN-Intelligence-Platform-Docs/apps/backend
( cd ~/platform/scratch/api-build/dist && sha256sum -c --quiet ../../api-build.dist.sha256 ) && echo BUILD-MATCHES-TESTED
bash ~/platform/tools/hygiene/live-build-check.sh --expect before        # source files old, dist old: "OK (before, as expected)"
sha256sum ~/start_all.sh ~/start_monitor.sh | diff - <(grep -E 'start_all|start_monitor' ~/platform/tools/hygiene/host-scripts/ORIGINALS.sha256) && echo SCRIPTS-AS-MEASURED
```
All three must succeed. `live-build-check.sh --expect before` replaces the earlier dist-only comparison: it compares the dist AND the five
source files (`src/main.ts`, `src/auth/auth.module.ts`, `src/auth/jwt.strategy.ts`, `src/workers/worker-jobs.controller.ts`,
`scripts/seed-dev-users.js`) with the manifests `~/platform/scratch/api-build.src.{old,new}.sha256`. If it says `mixed`, someone rebuilt or
edited the live backend: rebuild the stage copy (`cd ~/platform/scratch/api-build && npx nest build`), re-run `scratch-api-test.sh`,
regenerate the manifests (`rm` the two source manifests, then `live-build-check.sh --make-manifests`) and start again.

**Why the source is part of the window.** `~/restart.sh` and `sync-server.sh --restart` run `npx nest build` in the LIVE `apps/backend` and
start what that builds. A window that installed only the new `dist` would be undone by the next restart: the old `main.ts` ignores `HOST`
(the API binds `*:3001` again), and the old default JWT secret and the non-constant-time worker-token compare come back. So step W3
installs the five patched source files together with the dist, and W6 and section 4a prove the pair is consistent.

### 2.6 Announce the window

Tell everyone who uses the demo: the API and the training monitor restart; logins and pages come back on their own after about a minute.
Also tell whoever else restarts services (the other session that runs `sync-server.sh`): from the window on, the live source holds the
patched files and `restart.sh` is safe again, but nobody may sync the old source over them (a live sync needs `ALLOW_LIVE_SYNC=1`).

---

## 3. The window (D1). Target: 2 minutes. One ssh session, steps in order

Rollback for any step is section 6 (about 1 minute). Do not skip W1. Nothing is stopped until W0 has passed.

```
# W0  one ssh session for the whole window, and the GO / NO-GO checks (nothing is stopped yet; read only)
ssh -o BatchMode=yes $VIN_HOST
export PATH=~/envs/apps/bin:$PATH
STAMP=$(date -u +%Y%m%dT%H%M%SZ); echo $STAMP > ~/platform/rollback/P0.2.stamp
B=~/VIN-Intelligence-Platform-Docs/apps/backend
date -u +%M                                                   # NO-GO within a minute of :00 (the hourly discovery scan)
( cd ~/platform/scratch/api-build/dist && sha256sum -c --quiet ../../api-build.dist.sha256 ) && echo BUILD-MATCHES-TESTED
bash ~/platform/tools/hygiene/live-build-check.sh --expect before        # must say "OK (before, as expected)"
node ~/platform/tools/hygiene/check-jwt-secret.js                        # must say PASS: runs the NEW build's own secret check on the value the API
                                                                         # would see (process environment first, then .env); prints a length class only
psql -h /tmp -U vin -d vin_central -X -A -t -c "SELECT 'running gathering jobs', count(*) FROM gathering_jobs WHERE status='running'" \
  -c "SELECT 'running scrape jobs', count(*) FROM scrape_jobs WHERE status='running'"      # both 0
```
Any line that is not as stated: **stop here, change nothing**, fix it (section 2.2 explains the JWT fix and its cost) and re-run W0.
This W0 is the re-check of section 2.2 on the day: the preflight of 2.2 may be days old; the API is killed in W2, so a missing, blank or
old-default secret found only after that would leave the demo down until section 6 was run.

```
# W1  save the originals (reads only; copies go to non-live folders; the two .orig files sit next to the scripts as the plan says)
bash ~/platform/tools/hygiene/window-files.sh save $STAMP        # dist.prev and src.orig (the five source files) in ~/platform/rollback/p02-$STAMP
cp -p ~/start_all.sh     ~/platform/rollback/p02-$STAMP/start_all.sh.orig;     cp -p ~/start_all.sh     ~/start_all.sh.orig
cp -p ~/start_monitor.sh ~/platform/rollback/p02-$STAMP/start_monitor.sh.orig; cp -p ~/start_monitor.sh ~/start_monitor.sh.orig
ls ~/platform/rollback/p02-$STAMP        # expect dist.prev src.orig seed-dev-users.js.orig start_all.sh.orig start_monitor.sh.orig
```
```
# W2  stop ONLY the Nest API (by the pid on port 3001, as stop_all.sh does)
pid=$(ss -ltnpH | awk '$4 ~ /:3001$/' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2); echo "api pid $pid"; kill $pid
for i in $(seq 1 20); do ss -ltn | grep -qE '[:.]3001 ' || break; sleep 1; done
ss -ltn | grep -cE '[:.]3001 '           # expect 0
```
```
# W3  install the five patched source files AND the tested dist (atomic per file), then the two start scripts (cat > keeps each script's mode and inode)
bash ~/platform/tools/hygiene/window-files.sh install            # verifies "after" itself: source files new, dist = the tested build
cat ~/platform/tools/hygiene/host-scripts/start_all.sh.p02     > ~/start_all.sh
cat ~/platform/tools/hygiene/host-scripts/start_monitor.sh.p02 > ~/start_monitor.sh
bash ~/platform/tools/hygiene/window-files.sh allow              # writes ~/platform/run/live-allow.txt: exactly these five files and the dist directory
```
```
# W4  start the API. Only it is down, so only it starts; everything else prints "already running".
bash ~/start_all.sh
#   expect:  started vin-central-api :3001
# W4b ready within 40 s, else roll back AT ONCE (section 6) - do not debug with the demo down
for i in $(seq 1 40); do curl -s -o /dev/null --max-time 2 http://127.0.0.1:3001/api/health/ready && break; sleep 1; done
curl -s -o /dev/null -w 'api ready %{http_code}\n' http://127.0.0.1:3001/api/health/ready      # 200, else go to section 6 now
```
```
# W5  restart ONLY the training monitor (kills it by pid, restarts it with --host 127.0.0.1, prints its overview line)
bash ~/start_monitor.sh
```
```
# W5b the watchdog. Needs the user's go-ahead for this live file; a few seconds, no effect on the apps; refuses if anything is paused.
bash ~/platform/tools/watchdog/install-p08.sh --dry-run          # the checks only
bash ~/platform/tools/watchdog/install-p08.sh                    # replace ~/watchdog.sh (original in ~/watchdog.sh.orig), restart the watchdog, check the log line
#   rollback: bash ~/platform/tools/watchdog/rollback-p08.sh
```
```
# W6  verify before ending the window
ss -ltnH | awk '$4 ~ /:(3001|8600)$/ {print $4}'                      # expect exactly 127.0.0.1:3001 and 127.0.0.1:8600
curl -s -o /dev/null -w 'api ready      %{http_code}\n' http://127.0.0.1:3001/api/health/ready         # 200
curl -s -o /dev/null -w 'web 5190       %{http_code}\n' http://127.0.0.1:5190/                          # 200
curl -s -o /dev/null -w 'web->api proxy %{http_code}\n' http://127.0.0.1:5190/api/health/live          # 200 (the Vite proxy still reaches the API)
curl -s -o /dev/null -w 'monitor        %{http_code}\n' http://127.0.0.1:8600/api/overview             # 200
tail -n 12 ~/logs/vin-central-api.log | cut -c1-160                    # no "Failed to start", no JWT_SECRET message; "Nest application successfully started"
bash ~/platform/tools/probe-exposure.sh host --label after-p02         # expect RESULT: loopback only, exit 0
bash ~/platform/tools/hygiene/live-build-check.sh --expect after       # "OK (after, as expected)": source and dist agree
bash ~/platform/tools/stage/live-untouched.sh                          # expect "live-untouched: OK" with the allowed files listed (and nothing unexpected)
```
Window over. Expected total: well under 2 minutes of API downtime. Sessions survive the restart (the JWT secret is unchanged), so users only
see a few failed requests while the API was down.

---

## 4. After the window

1. **From the laptop** (curl and ssh only): `curl -s -o /dev/null -w '%{http_code}\n' --max-time 6 http://localhost:3001/api/health/live` through the
   tunnel prints 200; then log in at `http://localhost:5190` with **your own** superadmin account and open the vehicle list.
   `tools/probe-exposure.sh laptop --label after-p02` may be run by the user (it uses nc and curl); nothing should answer on `10.36.0.14`.
2. **Parity** (host, detached, about 10 minutes, GETs only, concurrency 1, nice 10):
   ```
   nice -n 10 ionice -c3 ~/platform/tools/baseline/capture.sh --as-of 2026-10-20 --no-prewarm --vin-step 4 --out ~/platform/baseline/recheck-p02
   python3 ~/platform/tools/baseline/compare.py compare ~/platform/baseline ~/platform/baseline/recheck-p02     # expect RESULT: UNCHANGED
   ```
   (The Nest API is not part of the Lab parity routes; the point is that the restart did not disturb the Lab or Oracle.)
3. **Live-untouched check** at the Phase 0 gate. `tools/stage/live-untouched.sh` now checks change time (ctime and mtime, so `rsync -a` writes
   and `chmod` are seen) on files, links AND directories (so deletions show as their directory) and the sha256 of every source file and of
   the dist against the P0.7 baseline. W3 wrote `~/platform/run/live-allow.txt` with exactly the five source files and the `dist/`
   directory (W3 merges them into the file), so the gate reports those as allowed and anything else as UNEXPECTED. The `.env` mode changes of
   section 2.3 change ctime too: `chmod-env.sh --apply` appends the `.env` files whose mode it actually changed to the same allow file. The
   scripts `~/start_all.sh`, `~/start_monitor.sh` and `~/watchdog.sh` are outside the live trees.
4. **Names the gate expects to find**: `ss` shows `127.0.0.1:3001` and `127.0.0.1:8600`; the probe summary says `loopback only`;
   `~/platform/rollback/P0.2.stamp` exists; `live-build-check.sh --expect after` is OK.

### 4a. After ANY later restart or rebuild of the live API

`restart.sh`, `sync-server.sh --restart` and `start_all.sh` after a crash can all rebuild or restart the API. After one of them, run:

```
bash ~/platform/tools/hygiene/live-build-check.sh --expect after       # source and dist agree and are the patched pair
bash ~/platform/tools/probe-exposure.sh host --label after-restart     # still loopback only
```
With the five source files installed (W3) a rebuild produces the patched code, so `HOST=127.0.0.1` keeps being honoured. If `live-build-check`
says `mixed` or `before`, something put the old source back (a live sync of the old tree): stop, and re-run W3 in a new window.

---

## 5. The dev-user step (D2). Independent of the window; no restart; reversible

Do it after the user has decided D2. Order matters: **presenter logins first, then deactivate.**

```
export PATH=~/envs/apps/bin:$PATH
PG="env PGHOST=/tmp PGPORT=5432 PGUSER=vin PGDATABASE=vin_central NODE_PATH=$HOME/platform/scratch/api-build/node_modules"
# D2.1  dry run: says what it would do (reset admin@demo.com and expert@demo.com), writes nothing
$PG node ~/platform/tools/hygiene/presenter-logins.js
# D2.2  apply: new random passwords, written ONLY to a mode-600 file; the previous hashes are saved (mode 600) for rollback
$PG node ~/platform/tools/hygiene/presenter-logins.js --apply
ls -l ~/platform/env/presenter-logins.env ~/platform/rollback/presenter-logins.prior.tsv       # both -rw-------
```
**The user reads the passwords themselves**, on their own terminal: `cat ~/platform/env/presenter-logins.env` (keys `PRESENTER_ADMIN_EMAIL`,
`PRESENTER_ADMIN_PASSWORD`, `PRESENTER_EXPERT_EMAIL`, `PRESENTER_EXPERT_PASSWORD`). Nothing in this runbook or in the script's output shows them.
Check the logins work without showing anything:
```
F=~/platform/env/presenter-logins.env
for k in ADMIN EXPERT; do
  e=$(grep -m1 "^PRESENTER_${k}_EMAIL=" $F | cut -d= -f2-); p=$(grep -m1 "^PRESENTER_${k}_PASSWORD=" $F | cut -d= -f2-)
  printf '{"email":"%s","password":"%s"}' "$e" "$p" | curl -s -o /dev/null -w "$k login %{http_code}\n" -X POST -H 'content-type: application/json' --data-binary @- http://127.0.0.1:3001/api/auth/login
done                                                       # expect 200 for both
```
Then deactivate the three development logins:
```
# D2.3  one transaction; prints the users table (no hashes) before and after; refuses if no other superadmin would remain
psql -h /tmp -p 5432 -U vin -d vin_central -X -v ON_ERROR_STOP=1 -f ~/platform/tools/hygiene/deactivate-dev-users.sql
#   expect "rows_deactivated 3" (or 0 on a second run) and is_active = f for the three @local.test rows; ids 1, 2, 3 stay t
```
Verify: in a browser, `dev.admin@local.test` now answers "This account is disabled." (no need to type the old password: any password gives the same answer),
and your own superadmin still logs in. An open session of a dev user stops working within about 10 seconds.

Note on sessions: changing a password does **not** revoke an already-issued token. The old `admin@demo.com` and `expert@demo.com` sessions stay valid until
their token expires (12 h by default). Rotating `JWT_SECRET` is the only way to cut them, and it logs everyone out.

**Rollback of D2**
```
psql -h /tmp -p 5432 -U vin -d vin_central -X -v ON_ERROR_STOP=1 -f ~/platform/tools/hygiene/reactivate-dev-users.sql     # the three dev logins work again (hashes were never touched)
$PG node ~/platform/tools/hygiene/presenter-logins.js --rollback --apply          # puts the previous password hashes of admin@demo.com and expert@demo.com back
```
(`--rollback` is a dry run without `--apply`. The saved hashes move to `presenter-logins.prior.tsv.rolled-back-<time>`; delete nothing: D14.)

---

## 6. Rollback of the window (about 1 minute; use at any point after W1)

```
export PATH=~/envs/apps/bin:$PATH
STAMP=$(cat ~/platform/rollback/P0.2.stamp); B=~/VIN-Intelligence-Platform-Docs/apps/backend
pid=$(ss -ltnpH | awk '$4 ~ /:3001$/' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2); [ -n "$pid" ] && kill $pid
for i in $(seq 1 20); do ss -ltn | grep -qE '[:.]3001 ' || break; sleep 1; done
bash ~/platform/tools/hygiene/window-files.sh restore $STAMP     # the five source files AND the dist back; verifies "before"
bash ~/platform/tools/hygiene/window-files.sh disallow           # remove ~/platform/run/live-allow.txt (nothing is allowed to differ any more)
cat ~/platform/rollback/p02-$STAMP/start_all.sh.orig     > ~/start_all.sh
cat ~/platform/rollback/p02-$STAMP/start_monitor.sh.orig > ~/start_monitor.sh
bash ~/start_all.sh        # starts the old API on *:3001 as before
bash ~/start_monitor.sh    # old monitor on 0.0.0.0:8600 as before
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health/ready      # 200
bash ~/platform/tools/stage/live-untouched.sh                    # expect OK (the files are byte-identical again; their change times are newer, so
                                                                  # it lists them: add them to live-allow.txt, or note the rollback in P0.3-P0.2.md)
```

| Change | Rollback |
| --- | --- |
| New dist and the five source files | `window-files.sh restore $STAMP` (above); the saved copies are in `~/platform/rollback/p02-$STAMP/{dist.prev,src.orig}` |
| `start_all.sh`, `start_monitor.sh` | `cat` the saved `.orig` back (above); `~/start_all.sh.orig` and `~/start_monitor.sh.orig` are the same files |
| `~/platform/run/live-allow.txt` | `window-files.sh disallow` |
| `~/watchdog.sh` and the watchdog process (W5b) | `bash ~/platform/tools/watchdog/rollback-p08.sh` (puts `~/watchdog.sh.orig` back and restarts the watchdog) |
| `.env` modes | `~/platform/rollback/P0.3.env-modes.before` (section 2.3) |
| `JWT_SECRET` set by `set-env-secret.sh` | copy the file saved under `~/platform/rollback/env-backups/` back; restart the API |
| Dev users deactivated | `reactivate-dev-users.sql` |
| Presenter passwords | `presenter-logins.js --rollback --apply` |

Everything above also appears in `~/platform/rollback/P0.3-P0.2.md` and, for the watchdog, `~/platform/rollback/P0.8.md`.

---

## 7. Key rotation

`tools/hygiene/ROTATION-LIST.md` lists the key names to rotate, who can rotate each, and the live effect. The key fragment printed in the audit transcript is
not identified there; say which provider it was.
