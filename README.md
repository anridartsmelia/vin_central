# VIN Central

Centralized VIN-intelligence platform: gathers auction and vehicle data from
multiple sources, links everything by **VIN**, tracks **field-level provenance**
(what value came from which source), and serves it through a REST API + web app.

## Repo layout
```
vin-central/        # the platform
  backend/          # NestJS + TypeORM + Postgres API
  frontend/         # React + Vite web app
  docker-compose.prod.yml, DEPLOY.md   # demo deployment
rad/                # Python + Playwright scrapers (Copart, IAAI, autoAstat, autohelperbot)
docs / *.md         # architecture, data dictionary, roadmaps
```

## Data sources
- **API:** API Auctions (apiauctions.io), NHTSA vPIC, CarFax (carfax.studio), myauto.ge
  (all integrations live in `vin-central/backend/src/integrations/` — the earlier
  standalone `integrations-api/` service was retired, see `vin-central/docs/`)
- **Scraped (browser):** Copart, IAAI, autoAstat, AutoHelperBot

Each source is stored in its own table with the full raw payload; a
`vehicle_attributes` layer records every parameter per source, and the canonical
VIN profile is resolved by a per-field-kind source-trust order.

## Run locally
- Backend/DB/Frontend: see [`vin-central/DEPLOY.md`](vin-central/DEPLOY.md) for the
  Docker path, or run `vin-central/backend` and `vin-central/frontend` directly
  (Postgres required).
- Scrapers: see [`rad/`](rad) — Playwright scripts that read credentials from
  `rad/.env` (not committed).

## Notes
- Secrets (`.env`), Playwright sessions (`.pw-profile*`), scraped data, and build
  output are gitignored and not part of this repo.
- Demo build uses TypeORM `synchronize` and has no auth yet — see DEPLOY.md before
  exposing publicly.
