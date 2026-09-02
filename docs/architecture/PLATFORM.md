# VIN Central

Centralized VIN intelligence platform. **VIN is the join key** across every source:

- **Copart** & **IAAI** — bulk CSV snapshots (from `apps/scrapers/data/`) imported into the DB
- **API Auctions** — per-VIN sale history / bids / reserve / photos (deduped)
- **NHTSA vPIC** — free factory-spec decode (deduped)

Where things live in the repo:

```
apps/backend/            # NestJS + TypeORM + Postgres API
apps/frontend/           # React + Vite UI (trigger + preview)
apps/scrapers/           # Python + Playwright scrapers + queue worker
deploy/docker-compose.yml  # Postgres (for those who have Docker)
```

## Prerequisites: PostgreSQL

**Option A — Docker (as originally planned):**
```bash
cd deploy
docker compose up -d          # Postgres on localhost:5433
# then set DATABASE_URL=postgres://vin:vin@localhost:5433/vin_central in backend/.env
```

**Option B — local Postgres (used on this machine, since Docker wasn't installed):**
Installed via Homebrew and running as a service:
```bash
brew install postgresql@16 && brew services start postgresql@16
psql -d postgres -c "CREATE ROLE vin LOGIN PASSWORD 'vin'; ALTER ROLE vin CREATEDB;"
createdb -O vin vin_central
# backend/.env uses: DATABASE_URL=postgres://vin:vin@localhost:5432/vin_central
```

## Backend
```bash
cd apps/backend
npm install
cp .env.example .env      # set APIAUCTIONS_API_TOKEN, RAD_DIR, DATABASE_URL
npm run start             # http://localhost:3001/api   (tables auto-create on boot)
```
`.env` keys: `DATABASE_URL`, `APIAUCTIONS_API_TOKEN`, `APIAUCTIONS_BASE_URL`,
`NHTSA_BASE_URL`, `RAD_DIR` (path to the `apps/scrapers/` folder + CSVs), `FRONTEND_ORIGIN`.

## Frontend
```bash
cd apps/frontend
npm install
npm run dev               # http://localhost:5173  (proxies /api -> :3001)
```

## API
| Method | Route | Purpose |
|---|---|---|
| POST | `/api/collect/vin?force=` | Collect a VIN via API Auctions + NHTSA. **Dedup:** skips API Auctions if a record already exists (unless `force=true`). |
| POST | `/api/carfax/collect?force=` | Request + download a CarFax PDF (carfax.studio): login → request → poll → save PDF. **Dedup:** skips if a report already exists (unless `force=true`). |
| GET | `/api/carfax/:vin/pdf` | Stream the stored CarFax PDF (inline). |
| POST | `/api/import/copart` | Import all `copart_inventory_*.csv` from `RAD_DIR/data` → DB. |
| POST | `/api/import/iaai` | Import all `iaai_search_*.csv` → DB. |
| POST | `/api/scrape/:source` | Trigger a scraper. `copart`/`iaai` enqueue a job on the worker queue (a vinworker pod scrapes + the CSV is ingested on completion); `autoastat` still spawns locally via `RAD_DIR` (body `{vin}`). |
| GET | `/api/vehicles?search=&page=` | Paginated list with per-source presence flags. |
| GET | `/api/vehicles/:vin` | Unified record joining all sources on VIN. |
| GET | `/api/runs?limit=` | Collection-run audit log. |

## Data model (VIN-centric)
```
vehicles (vin PK) ── copart_lots (vin FK, n)
                  ── iaai_lots   (vin FK, n)
                  ── apiauctions_records (vin unique) ← dedup checks this row
                  ── nhtsa_decodes       (vin unique)
collection_runs   (audit log of every trigger)
```
Each source table keeps typed key columns **plus** the full raw JSON/row.

## Notes
- **Dedup:** API Auctions & NHTSA are cached per-VIN; a second collect returns
  `cached` without re-calling (verified). Use the *force refresh* toggle to override.
- **Scrapers** open a real browser and may need manual login / Cloudflare — the UI
  launches them and streams status into Run history; they are not fully unattended.
- **Schema:** TypeORM `synchronize` (dev). Switch to migrations before production.
