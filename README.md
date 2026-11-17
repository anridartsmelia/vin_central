# VIN Central

VIN Central is Caucasus Auto's internal platform for cars bought at US auctions and sold in Georgia. Type a VIN and it
gathers what every source knows about that car (auction lots, specs, history reports, Georgian market listings), links
it by **VIN**, records which value came from which source, and answers with prices, a max-bid, market signals and dealer
matches. Experts and admins use it behind a login; a chat assistant answers questions about the same data.

## Repository layout

| Folder | What it is |
| --- | --- |
| `apps/backend` | NestJS + Postgres API: sign-in and sessions, collection from every source, provenance, VIN reports, AI assessment, chat assistant API, scheduler, audit, and the gateway (`/api/m/**`) to the Python app. SQL migrations in `src/platform-db`. |
| `apps/frontend-next` | The unified web app (React + Vite): car lookup, prices, market, dealers, admin. Served by the backend on stage and the demo. |
| `apps/frontend` | The web app DevOps deploys today. `apps/frontend-next` replaces it at cutover. |
| `apps/assistant-web` | The chat assistant's web app, served at `/chat/`. |
| `apps/models` | The Python app (FastAPI) and its workers (estimate, batch, tailer, gpu) on a Postgres job queue. It runs the demand-lab library (separate repository `vin-demand-lab`) for prices and forecasts. |
| `apps/scrapers` | Python + Playwright scrapers and `vinworker`, the worker that takes scrape jobs from the backend. |
| `deploy` | For DevOps: Docker Compose, Kubernetes manifests, every process and key (`services.yaml`, `CONFIG.md`), database roles (`db/bootstrap`), the demo instance (`demo/README.md`). |
| `docs` | Contracts, data dictionary, architecture, runbooks. Start at [docs/README.md](docs/README.md). |
| `tools` | Scripts for the GPU host: stage, demo, verification, backups. Start at [tools/README.md](tools/README.md). |

## How it fits together

```
 browser ──> backend (Nest)  /api, web app, /chat/, gateway /api/m/**
                │   ▲  scrape jobs (HTTP, scoped service tokens)
                │   └──────────────────────────────  vinworker (apps/scrapers): Copart, IAAI, myauto, AutoHelperBot
                │ signed identity header, loopback only
                v
             Python app (apps/models) ──> demand-lab library: prices, forecasts, dealer matches
                │
                v
             Postgres: the platform tables, ops.* (jobs, audit, sessions), models.* (model registry)
             workers (estimate, batch, tailer) take jobs from ops.job
```

Outside sources: API Auctions, CarFax (carfax.studio), NHTSA vPIC, myauto.ge, Copart, IAAI, AutoHelperBot, the
company data warehouse (read-only), and the Anthropic API for the AI assessment and the chat assistant.

## Environments

| Environment | Where | What |
| --- | --- | --- |
| live | DevOps's deployment, and a copy on the GPU host 10.36.0.14 | The system people use today (`apps/backend` + `apps/frontend`). Stage and the demo copy their data from the GPU host copy, read-only. |
| stage | GPU host, `~/platform` | Releases built from this repository and tested there first (`tools/stage`). Its own Postgres cluster (port 5434). |
| demo | GPU host, port 8080 | A frozen copy for showing the platform ([deploy/demo/README.md](deploy/demo/README.md)). |

## Working on it

Code is edited on a laptop and built and tested on the GPU host:

```bash
cp tools/host.env.example tools/host.env          # once: set VIN_HOST=<account>@10.36.0.14
tools/sync-stage.sh --label my-change              # copy the code to ~/platform/releases/my-change on the host
ssh "$VIN_HOST" '~/platform/tools/stage/stack.sh build my-change'
tools/ci-host.sh <package>                         # a verification script from tools/ci, run on the host
```

Tests, run inside each app on the host:

| App | Command |
| --- | --- |
| backend | `npm run build && node --test test/*.test.js src/*/test/*.test.js` (tests marked "stage" or "db" need a scratch database) |
| frontend-next | `npm test`, `npm run i18n:check`, `npm run tips:check`, `npm run access:check` |
| assistant-web | `npm test` |
| models | `python -m unittest discover -s tests/<folder> -t .` per folder (`server`, `vin`, `compute`, `worker`) |
| scrapers | `python -m unittest discover -s vinworker/tests -t .` |

Every user flow, end to end, on a private door of a built release (the route contract for every role, sign-in, admin, cars, reports,
the gateway, the chat assistant, and every page of the web app in a headless browser; no paid key, fake chat engine):

```bash
ssh "$VIN_HOST" '~/platform/tools/stage/flows.sh my-change'
```

A local setup also works for the backend and the web apps: Postgres from `deploy/docker-compose.yml`, then
`cp apps/backend/.env.example apps/backend/.env`, `npm install` and `npm run start:dev` in `apps/backend`, and
`npm run dev` in `apps/frontend-next`.

## Rules worth knowing

- **Secrets are never committed.** `.env` files, Playwright profiles and scraped data are git-ignored. On the host the
  secrets live in `~/platform/env/*.env` (mode 600); `deploy/CONFIG.md` lists the key names.
- **DevOps owns** `Dockerfile`, `.dockerignore`, `.gitlab-ci.yml`, `nginx.conf` and `docker-entrypoint.d/` in every app.
  They are byte-for-byte DevOps's copies; `tools/hygiene/check-devops-owned.sh` fails if one changes
  ([docs/devops-owned-files.md](docs/devops-owned-files.md)).
- **Applied SQL migrations never change.** The runner records the sha256 of every applied file and refuses one whose
  bytes changed. A fix is a new migration file.
- **Stage and the demo never write to live.** The tools refuse live paths and the live database.
