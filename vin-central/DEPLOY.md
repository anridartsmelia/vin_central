# Deploying VIN Central (demo)

A one-command Docker deployment of the **API-backed** platform: Postgres +
NestJS backend + React frontend (nginx). Good for a demo on any server with
Docker.

## What runs where
- **In containers (this compose):** Postgres, backend API, frontend, and the
  **API-based data collection** — API Auctions, NHTSA, CarFax.
- **NOT in containers:** the browser scrapers (Copart, IAAI, autoAstat,
  autohelperbot). They need real browsers, site logins, Cloudflare interaction,
  and (for autohelperbot) the work VPN — so they run on a separate operator
  machine and their exports/JSON are imported into the DB. `RAD_DIR` is left
  unset in the container on purpose; the scrape/autohelperbot endpoints will
  simply be unavailable there.

## Run it
```bash
cd vin-central
cp .env.example .env          # fill APIAUCTIONS_API_TOKEN, CARFAX_USER/PASSWORD
docker compose -f docker-compose.prod.yml up -d --build
```
Open **http://<server>:8080**. The frontend proxies `/api` to the backend, so
there's a single public port.

## Demo caveats (read before exposing publicly)
- **No authentication yet** — anyone who can reach the URL can use the API. For
  a demo keep it behind a firewall / private network / basic-auth proxy, or add
  the planned JWT auth before a public launch.
- **Schema** is auto-created via TypeORM `synchronize` (dev/demo convenience) —
  switch to migrations for a real production deployment.
- **CarFax PDFs** persist in the `carfax` docker volume.
- Put a TLS-terminating reverse proxy (Caddy/Traefik/nginx) in front for HTTPS.

## Loading data for the demo
- `POST /api/collect/vin { "vin": "..." }` — API Auctions + NHTSA (works in-container).
- `POST /api/carfax/collect { "vin": "..." }` — CarFax (works in-container).
- Copart/IAAI CSVs and autohelperbot are ingested from the operator machine
  (run the scrapers there, then import), since browsers can't run here.
