# VIN Intelligence Platform

Centralized VIN-intelligence platform for tracking US-auction and Georgian-market
vehicles. It gathers auction and vehicle data from multiple sources, links
everything by **VIN**, tracks **field-level provenance** (which value came from
which source), and serves it through a REST API + web app used by the team.

## Repository layout

```
apps/
  backend/      NestJS + TypeORM + Postgres API — auth, orchestration,
                integrations (API Auctions, NHTSA vPIC, CarFax, myauto.ge),
                provenance, admin, worker-job queue
  frontend/     React + Vite web app — VIN lookup, vehicle explorer,
                myauto.ge market data, admin dashboard
  scrapers/     Python + Playwright browser scrapers (Copart, IAAI, autoAstat,
                AutoHelperBot, myauto.ge) + the queue worker that runs them

deploy/
  DEPLOY.md                one-command Docker demo deployment
  docker-compose.yml       Postgres only (local dev convenience)
  docker-compose.prod.yml  Postgres + backend + frontend + scraper worker
  k8s/                     Kubernetes manifests (namespace, deployments, secrets examples)
  INFRA_RESOURCE_REQUEST.md

docs/
  architecture/  system architecture, platform guide (API + data model),
                 data dictionary, integration notes,
                 AI_ARCHITECTURE.md — the AI decision engine
  planning/      roadmaps, MVP plan, Jira import
  prompts/       LLM prompt scratch files used to generate the docs
  assets/        presentations & whiteboards (large binaries, not committed)
```

## Data sources

- **API:** API Auctions (apiauctions.io), NHTSA vPIC, CarFax (carfax.studio), myauto.ge
- **Scraped (browser):** Copart, IAAI, autoAstat, AutoHelperBot

Each source is stored in its own table with the full raw payload; a
`vehicle_attributes` layer records every parameter per source, and the canonical
VIN profile is resolved by a per-field-kind source-trust order. See
[`docs/architecture/PLATFORM.md`](docs/architecture/PLATFORM.md) for the API
surface and data model.

## Run locally

Postgres is required (Docker via `deploy/docker-compose.yml`, or a local install).

```bash
# API — http://localhost:3001/api
cd apps/backend && npm install && cp .env.example .env && npm run start

# Web app — http://localhost:5173 (proxies /api -> :3001)
cd apps/frontend && npm install && npm run dev

# Scrapers / worker (real browser; credentials in apps/scrapers/.env)
cd apps/scrapers && pip install -U pip && pip install -e . && vinworker start --workers 2
```

## Deploy

- **Docker demo:** [`deploy/DEPLOY.md`](deploy/DEPLOY.md) — Postgres + backend +
  frontend behind one port. Browser scrapers run on a separate operator machine.
- **Kubernetes:** [`deploy/k8s/README.md`](deploy/k8s/README.md).

## Notes

- Secrets (`.env`), Playwright sessions (`.pw-profile*`), scraped data
  (`apps/scrapers/data/`), large doc binaries (`docs/assets/`), and build output
  are gitignored — not part of this repo.
- Demo build uses TypeORM `synchronize`; switch to migrations before a real
  production deployment (see `deploy/DEPLOY.md` caveats).
