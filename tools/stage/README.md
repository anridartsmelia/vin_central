# tools/stage - the staging scaffold and the application stack

Everything here runs on the GPU host (`10.36.0.14`), never on the laptop. The laptop only uses `tools/sync-stage.sh`,
`tools/ci-host.sh` and `tools/stage-tunnel.sh` (ssh and rsync). Stage never touches the live demo: it has its own Postgres cluster
(127.0.0.1:5434), its own data root (`~/platform/data`) and its own ports.

## The whole stage in two commands

    tools/stage/up.sh        # cluster, supervisor, memory guard, then: Python app :8199, Nest + web + gateway :3101, estimate worker, batch worker, tailer
    tools/stage/down.sh      # the reverse (workers drain first); --keep-pg leaves the stage database up
    tools/stage/up.sh --infra-only   # only the scaffold (database, supervisor, memory guard); --with-gpu and --replica add a GPU worker / Nest :3102
    tools/stage/status.sh    # ports, processes, memory guard, the stack, the gateway table

Open `http://localhost:3101` through `tools/stage-tunnel.sh start` from the laptop. `tools/stage/stack.sh` is the stack on its own
(`start|stop|status|build`, `--only models,nest,estimate,batch,tailer,gpu,nest2`). It runs the release `~/platform/current-stage/platform`
(override `STAGE_RELEASE`), built in place by `stack.sh build [label]` (`npm ci` + `nest build` of the backend and `npm ci` + `vite build` of
`apps/frontend-next`; `node_modules` and `dist` survive a re-sync because `tools/sync-stage.sh` never deletes excluded paths). Code reaches the host
only through `tools/sync-stage.sh --label NAME` (the integration release is `p2int`), then `ln -sfn releases/NAME ~/platform/current-stage`.
Every application is a stage process (`VIN_STAGE=1`, `VIN_PLATFORM_ROLE` api, estimate, batch, tailer or gpu), loopback only, nice 10 (Nest 0), stage
database only, the staged library `~/platform/releases/p14/lab/backend` (`STAGE_LAB`), `VIN_ORACLE_URL` on a closed port, behind `can-start.sh`.
`STAGE_FIT_VERSION` (default `stage-phase2`) is part of the price-cache key and is set only here, so every process agrees.

The gateway talks to the Python app. Which upstream answers is a file, `~/platform/run/gateway.routes.json`, created in `models` mode by the stack and
re-read by Nest within a second, no restart: `gateway-mode.sh models | legacy-stub PORT | show`. `gateway-mode.sh legacy` (the old live services) is
refused unless `ALLOW_LIVE_LEGACY_READS=1`: no stage process may call the live Oracle.

| Script | What it does |
| --- | --- |
| `ports.env` | live and stage port map (live ports 3001 5190 5173 5180 8099 8110 8600 5432 are frozen) |
| `lib.sh` | shared helpers: env-file parser (never sourced), `port_guard`, `path_in_live`, `assert_stage_data` |
| `pg-stage.sh` | stage cluster: `build`, `start`, `stop`, `status`, `restore`, `sanitise`, `passwords`, `verify`, `psql` |
| `sanitise.sql` | cancels live scrape jobs, disables worker schedules, dead-letters in-flight gathering jobs, deactivates the three @local.test development users |
| `data-stage.sh` | builds and verifies the stage data root (derived, vincentral incl. champion fits, reference, snapshots) |
| `supervisor.sh`, `supervisord.conf` | supervisord in `~/platform/venv-tools`, empty program set, unix socket only |
| `memguard.sh`, `memguard-test.sh`, `can-start.sh` | memory guard (warn < 20 GB, stop < 12 GB; batch and gpu first; acts only on `VIN_STAGE=1`), its test (own marker `VIN_STAGE=memguard-test`, so it can never stop a real stage program), the start gate (also refuses while the host watchdog has no role allow-list, P0.8) |
| `cgroup-test.sh` | proves `systemd-run --user --scope -p MemoryMax=...` is enforced on this host |
| `up.sh`, `down.sh`, `ensure.sh`, `status.sh` | bring the scaffold up or down, keep it up (silent), show it (status also fails if a stage port listens beyond 127.0.0.1). `20-stage.cron.pending` is the cron line for ensure.sh, NOT installed (needs the user) |
| `live-untouched.sh` | the gate: change time (ctime and mtime) of files, links and directories newer than `~/platform/.phase0-marker`, plus sha256 of every source file and the backend dist against the P0.7 baseline; allowed live writes are listed in `~/platform/run/live-allow.txt`. Self-test: `tools/ci/live-untouched-selftest.sh` |
| `verify-p04.sh` | the P0.4 verification, run through `tools/ci-host.sh P0.4` |

| `stack.sh` | the application stack (see above): `start`, `stop`, `status`, `build`; pid files `~/platform/run/stack-*.pid` and `api-3101.pid`, logs `~/platform/logs/stack-*.log` and `stage-api-3101.log` (JSON) |
| `api.sh` | the stage Nest API on :3101 or :3102 (`--web`, `--ctx`, `--routes`, `--scheduler`, `--migrate`, `--legacy`, `--db p22i_NAME` for a scratch database of the stage cluster) |
| `gateway-mode.sh` | which upstream the gateway talks to (`models`, `legacy-stub PORT`, `show`); hot-reloaded, no restart |
| `flows.sh` | every user flow end to end on a private door of a built release (`flows.sh <label> [port]`, default :3106): API flows (`apps/backend/test/stage-flows.js`) and browser flows (`e2e/real-browse.spec.ts`, `e2e/real-door.spec.ts`); no paid key, fake chat engine |

Each stage application sets `VIN_STAGE=1` and `VIN_PLATFORM_ROLE=<api|estimate|batch|gpu|tailer>` (the memory guard and the watchdog allow-list
key on both), binds only 127.0.0.1, and starts only after `can-start.sh` and `port_guard`. They are plain background processes with pid files, not
supervisor programs: `deploy/services.yaml` and `tools/gen-host.py` describe the same programs for the supervisor and for Kubernetes and are
not yet updated for the newer key names.

Typical use (laptop):

    tools/sync-stage.sh --tools                 # push tools/stage, ci-host.sh, sync-stage.sh to ~/platform/tools
    tools/sync-stage.sh --label p11 --dry-run   # what a release sync would send (it refuses every live path)
    tools/ci-host.sh P0.4                       # run the verification on the host, log and exit file in ~/platform/logs/ci
    tools/stage-tunnel.sh start                 # localhost:3101 and :3201 to the stage web ports (open http://localhost:3101 after up.sh)
    tools/ci-host.sh P2.2                       # the Phase 2 integration verification (about 5 minutes; it starts and stops the stack itself)
