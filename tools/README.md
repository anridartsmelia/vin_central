# tools

Scripts for running VIN Central on the GPU host 10.36.0.14. Everything here runs **on the host** (under `~/platform`,
copied there with `sync-stage.sh --tools`), except the three laptop tools at the top. No script prints a secret: env files
are parsed, never sourced, and only key names are ever shown.

## On the laptop

| Path | What it does |
| --- | --- |
| `host.env.example` | Copy to `host.env` (git-ignored) and set `VIN_HOST=<account>@10.36.0.14` |
| `sync-stage.sh` | Copies the repository to `~/platform/releases/<label>/` on the host, or `--tools` to `~/platform/tools/`. Refuses every live path |
| `ci-host.sh` | Runs a verification script from `ci/` on the host and keeps its log and exit code in `~/platform/logs/ci` |

## On the host

| Path | What it does |
| --- | --- |
| `stage/` | The stage environment: its own Postgres cluster (5434), supervisor, memory guard, build and start of a release. See [stage/README.md](stage/README.md) |
| `demo/` | The demo instance on port 8080: freeze a release, copy live data, start, go live on the network, roll back. See [../deploy/demo/README.md](../deploy/demo/README.md) |
| `ci/` | Verification scripts. Their names (`P1.1.sh`, `P2.4.sh`, ...) are the step numbers of the platform plan (`docs/architecture/PLATFORM-UNIFIED.md`, section 9); `models.sh` checks the Python app |
| `backup/` | Nightly Postgres and data backups, retention, and a restore test (installed by `cron-install.sh`) |
| `baseline/` | Captures what the live system answers for 100 VINs and compares a new build against it |
| `hygiene/` | Secret rotation and exposure-closure runbook, env file modes, the DevOps-owned file check (`check-devops-owned.sh`, `gen-devops-owned.sh`) |
| `pg-rehearsal/` | Rehearsal of the Postgres hardening on a scratch copy (`docs/runbooks/pg-hardening.md`) |
| `watchdog/` | Installs and rolls back the role allow-list of the host watchdog |
| `edge-guard/` | A small HTTP Basic proxy for one loopback port. Built but not enabled |
| `gen-host.py`, `gen-helm-values.py`, `gen-common.py` | Render supervisor programs and Helm values from `deploy/services.yaml` |
| `probe-exposure.sh` | Lists every port that listens beyond loopback (the demo's `go-live.sh` uses it) |
| `server-watchdog.sh` | Pauses GPU and CPU jobs when the machine runs hot |
| `live-guardian.sh` | Restarts a live app that has been down for three minutes |
| `cron-install.sh` | The only script that edits the crontab: installs the files in `~/platform/cron.d` |
