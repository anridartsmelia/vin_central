# Caucasus Auto Unified Platform: target architecture and build plan

Status: final plan, reviewed for feasibility, awaiting the user's decisions (section 13).
Date: 2026-10-20.
Scope: merge vin-central, vin-demand-lab and vin-oracle into one platform with exactly ONE web app, ONE NestJS API and ONE Python API, plus separate workers.
Nothing in this document has been executed. It is a plan. The standing rule applies to all of it: nothing runs on the laptop; everything that must be executed or measured runs on the GPU host (10.36.0.14).

Contents

  1. Summary for a manager
  2. Target architecture (topology)
  3. Identity, roles and the two-API trust model
  4. Long-running work and responsiveness
  5. Data architecture
  6. Frontend architecture
  7. Deployment architecture (host today, Kubernetes later)
  8. How each current product maps in
  9. Phased build plan with every work package
  10. Safety rules and rollback
  11. Security findings fixed by Phase 0
  12. Risks
  13. Decisions the user must make
  14. Launch table of work packages
  15. Disposition of the feasibility review (applied, adjusted, rejected)

=====================================================================
1. SUMMARY FOR A MANAGER
=====================================================================

What the unified platform is

  Today there are three separate products that each have their own screens, their own login (or none), and their own server:

    vin-central      the data and collection system (cars, auctions, CarFax, dealers, admin)
    Demand Lab       the forecasting system (market, trends, price by VIN, learning pages)
    VIN Oracle       the "give me a VIN, get a verdict" page

  The unified platform replaces the three web sites with ONE web application at ONE address, with ONE login, ONE menu, ONE look and feel, and English plus Georgian everywhere. Behind it there are exactly two servers: one NestJS server (people, roles, business data, jobs, and the front door for everything) and one Python server (all the price and forecast calculations). Heavy background work (scraping auction sites, training models, nightly refreshes) runs in separate worker programs that nobody opens in a browser.

What changes for users

  - One address and one login instead of three addresses and (for two of them) no login.
  - The VIN box on the Car page replaces three different VIN boxes. One page shows one verdict.
  - Dealers and Admin areas appear in the menu only for managers and experts with the right role. Dealer data never leaves the company's own system, and every read of it is recorded.
  - Every number shows which data snapshot and which date it comes from. If a number rests on stale or unvalidated data, the page says so.
  - A price lookup that needs real computing no longer freezes the page: the page shows "Preparing the price" and fills in when ready. If the system is busy or warming up it says that, and never pretends it "cannot value" the car.
  - The training monitor and outcomes dashboards become pages inside the app (first as embedded pages, then native).
  - The old addresses (5190, 5173, 5180, 8600) keep working for weeks after the switch, as redirects into the new app.

What stays

  - All forecasting numbers. VIN Oracle and Demand Lab give identical numbers by construction because they call one library function. The only permitted differences are listed in docs/parity-deltas.md and need the user's approval.
  - The model cards and glossary (one source of explanations, now shown in Dealers and Admin too).
  - The scrapers, the spend caps, JWT login with roles superadmin, admin, expert, the dealers recommender (internal, Georgia only, behind login).
  - DevOps ownership of the Kubernetes target: their Dockerfiles, nginx config and CI files are carried over byte for byte and guarded by a checksum.
  - No model training on the laptop. Language-model chat only through the role-aware assistant (amended by the owner 2026-11-02, rule 15).

How the live demo stays alive

  The plan never edits the running demo. Everything is built side by side on the same host, with its own database cluster, its own data copy and its own ports, and with its own memory guard. The first things done are backups (the platform has never had one), closing the one monitor page and the API that listen to the whole network, and a measurement of what the live demo returns today so the new system can be compared with it.
  The live trees on the host are never written to again after Phase 0. The switch to the new system is a single announced window of about 30 minutes, with a rehearsed rollback of under 5 minutes (start the untouched old programs again). All database changes before the final cleanup are additive, so the old programs keep working on the same database.

When

  About 12 to 13 calendar weeks to a cutover-ready state with 5 to 6 parallel workers on separate directories; about 140 engineer-days of effort in total (with 3 workers expect 15 to 18 weeks). The first visible milestone, one URL with one login and role-gated menu on a staging port, arrives at the end of Phase 2 (about week 6). Critical path: Phase 0, then database spine (P1.1), registry (P1.3) and Python environment (P1.4), then the Python app and compute path (P2.6, P2.8), then the library change set (P3.1), the nightly pipeline (P3.3), a three-night soak (P4.4), cutover.

What the user must decide first (details in section 13)

  Approve the two short live restarts of Phase 0 (D1), decide what happens to the shared-password dev accounts (D2), where the second backup copy goes (D3), who supplies the secret files the new services need (D17), whether staging gets its own database cluster (D18, recommended yes), and whether the host's live code folders are frozen for the duration (D19).

=====================================================================
2. TARGET ARCHITECTURE (TOPOLOGY)
=====================================================================

  Browser (managers, experts, admins; English and Georgian)
     |  ONE origin. Hash router. Cookie session (HttpOnly, SameSite=Lax) or Bearer token.
     |  host   : http://localhost:3101 on stage, http://localhost:3001 after cutover (through the existing ssh tunnel)
     |  k8s    : https://vin-central[-test].caucasusauto.com  ("/" and "/api/" -> nginx web image, port 8080)
     v
  +---------------------------------------------------------------------------------------------------+
  | ONE NESTJS API   apps/backend      host: node dist/main.js, HOST=127.0.0.1                         |
  |                                    k8s : vincentralbackend-cai, port 8080                          |
  |  web     : ServeStatic(apps/frontend dist) on the host only; in k8s the nginx web image serves it  |
  |  auth    : users, roles superadmin|admin|expert, JWT 12 h, DB re-check <= 10 s, cookie + CSRF header|
  |  domain  : vehicles collect carfax myauto autohelperbot discovery dealers settings admin layout    |
  |            runs ai provenance storage                                                              |
  |  gateway : /api/m/** -> policy table (path -> roles, class) -> signs an assertion (60 s) -> Python |
  |  jobs    : /api/jobs (one view over both job tables), worker-api (HTTP claim for scrapers),        |
  |            scheduler (leader under pg_advisory_lock), DAG enqueue, lease reaper that REQUEUES      |
  |  ops     : audit log writer, spend ledger, /api/health/{live,ready,platform}, /metrics,            |
  |            /api/ops/overview read straight from Postgres (survives a Python outage)                |
  +---+----------------------------+---------------------------------------+---------------------------+
      | SQL role vin_core          | HTTP, loopback 127.0.0.1:8199 (stage)  | worker-api over HTTP, scoped
      v                            | then :8099 (final). k8s: ClusterIP,    | service token
  +---------------------------+    | NetworkPolicy from api pods only       v
  | POSTGRES 16               |    v                                       scraper workers (vinworker)
  | LIVE cluster :5432        | +--------------------------------------------+  Copart, IAAI, myauto on the host;
  |   db vin_central          | | ONE PYTHON API   apps/models  FastAPI      |  AutoHelperBot only with the
  | STAGE cluster :5434       | |  package platform_models (new) + library   |  capability office-vpn
  |   db vin_central_stage    | |  demandlab (unchanged until P3.1)          |
  |  schemas:                 | |  routers: /m/lab (api.py mounted as is),   |
  |   public  Nest-owned      | |   /m/vin (Oracle folded in), /m/models,    |
  |   ops     jobs, audit,    | |   /m/glossary, /m/ops (monitor+outcomes),  |
  |           ledger, tokens  | |   /m/jobs                                  |
  |   models  registry, runs, | |  one asyncio loop: light routes + cache    |
  |           caches, units   | |  hits ONLY. No fitting, no torch (target), |
  |   dealers 7 pipeline      | |  no ClickHouse, no writes to the data      |
  |           tables (stay in | |  volume at serve time (target), no CORS,   |
  |           public until P6)| |  no cookies. Follows the registry pointer. |
  | roles: vin_core,          | +----------------+---------------------------+
  |  vin_models, vin_batch,   |                  | enqueue and await ops.job
  |  vin_backup  (old: vin)   |<-----------------+ (LISTEN/NOTIFY)
  +-------------+-------------+
                ^  claim / heartbeat / complete (SQL functions)
  +-------------+--------------------------------------------------------------------------------+
  | WORKERS (no ports, never user-facing, same image different command, heartbeat rows)           |
  |  estimate x2 | batch x1 | gpu x0-1 | scrape xN | tailer | backup and retention (cron)         |
  +-------------+--------------------------------------------------------------------------------+
                |  DATA ROOT (host: ~/platform/data, a POSIX path; k8s: a shared volume)
                v   warehouse/<id>  central/<id>  derived/<id>  dealers/<id> (0700, PII)
                    models/<target>/<approach>/<fit_key>.pkl (+sha256)  checkpoints/  reference/<sha>
                    CURRENT.json (mirror of the registry pointer 'serving')
                ClickHouse 10.25.0.114:8123: read-only, reached ONLY by batch freeze jobs

  LIVE DEMO (frozen, untouched until cutover):
     :3001 Nest   :5190 central vite   :8099 demandlab API   :5173 lab vite   :8110 oracle API
     :5180 oracle vite   :8600 monitor (loopback after Phase 0)   :5432 Postgres, db vin_central

  STAGE (side by side, work-package built, own cluster, own data copy):
     :3101 Nest + web   :3102 second replica (tests only)   :8199 Python API
     :5434 stage Postgres cluster   workers (no ports)
     :5433 scratch cluster (restore tests, hardening rehearsal)   :3201 / :8299 cutover rehearsal

  AFTER CUTOVER:
     :3001 Nest + web   :8099 Python API (loopback)   workers
     :5173 :5180 :5190 :8600 -> small redirector (old hash route -> new hash route)
     :8110 and the old :3001 programs stopped; a loopback-only fallback monitor stays until the native ops pages ship

=====================================================================
3. IDENTITY, ROLES AND THE TWO-API TRUST MODEL
=====================================================================

Browser to Nest
  - Cookie session carrying the same HS256 JWT as today (HttpOnly, SameSite=Lax, Secure when COOKIE_SECURE=true), or Authorization: Bearer (scripts, rollback, tools).
  - Cookie name differs per environment: vc_session on the live platform, vc_session_stage on stage, and stage uses its own JWT secret, so a stage cookie that leaks onto the live tunnel (browsers do not scope cookies by port) is ignored and fails closed. Over HTTPS in Kubernetes the cookie gets the __Host- prefix.
  - Cookie auth makes <a>, <img>, PDF and iframe requests work (the Bearer-only design needs the reqBlob workaround).
  - CSRF: state-changing requests with cookie auth need header X-VC-Csrf. This header-only design is accepted explicitly: SameSite=Lax treats the unauthenticated localhost apps on other ports as same-site, so the header is the real protection, and the old Vite apps are retired at cutover.
  - The JWT strategy keeps its DB re-check (10 s cache): disabling a user or changing a role takes effect within 10 s everywhere, including Python, because Nest authorises first and signs a fresh assertion per request.
  - Login is throttled (5 per minute per IP and email, with lockout); /api/m is limited to 120 per minute per user.

Nest to Python (decided once, in P1.5)
  - Every proxied call carries header X-Platform-Identity: a JWT signed ES256 (ECDSA P-256), claims {iss:'vin-nest', aud:'vin-models', sub, email, role, scopes[], rid, iat, exp = iat + 60 s, kid}.
  - Nest holds the private key (env ASSERTION_PRIVATE_KEY, base64 of the PEM, because the .env parsers here are not multi-line safe). Python holds only the public key set (PYTHON_TRUSTED_KEYS). Python can never mint a user; JWT_SECRET is never distributed.
  - ES256 is chosen because Nest's existing jsonwebtoken stack signs it with no new dependency (it does not support EdDSA). The Python lock deliberately adds pyjwt and cryptography (PyPI is reachable from the host). There is no HS256 fallback: one algorithm, one code path.
  - Python verifies signature, aud, exp (5 s leeway) and kid (two kids accepted during rotation), returns 401 for everything else, applies per-router role checks as defence in depth, and strips cookies.
  - /livez and /readyz answer any caller on the pod or host network (kubelet probes arrive on the pod IP, not loopback) and return status only, never data. The gateway never routes to them. Everything else needs a valid assertion.
  - Python binds 127.0.0.1 on the host; in Kubernetes it is a ClusterIP service with no ingress and a NetworkPolicy admitting only api and worker pods. It has no CORS.
  - Key rotation: on the host, swap the env files and restart (two kids accepted in between). In Kubernetes the Vault file is baked into the image at build time, so rotation means rebuilding and redeploying both images. This is documented in the DevOps request. The private key lives only in the Nest image; the models image has the public key, its service token and its database role password.

Python and workers to Nest (rare)
  - X-Service-Token, one token per client class (models-api, worker-batch, worker-gpu, worker-scrape), stored hashed in ops.service_client with scopes and expiry, compared with timingSafeEqual, two active tokens during rotation. Scopes: worker:claim, internal:spend, internal:profile. This replaces the single shared WORKER_TOKEN (the old token is accepted behind a flag for old scrapers until retired).
  - Workers never call the Python API. They import the library and write files and Postgres.

Gateway contract
  - The browser calls /api/m/<path>; Nest strips /api and Python serves /m/<path>. The prefix m resolves today's collisions (/api/health, /api/ai, /api/models, /api/glossary). Nest-native routes stay at /api/*.
  - A policy table (apps/backend/src/gateway/access.ts) maps path patterns to roles and a class (light, heavy, ops). A generated file in the frontend (access.generated.ts, committed, with a drift check in the monorepo CI) drives the menu, so role gating has one source.
  - Nest enforces per-user concurrency (3 in flight), timeouts (light 8 s, heavy 40 s), a 1 MB body limit (50 MB only on /api/worker-api/complete), request-id propagation, an audit row for every VIN and dealer read, and a stale-on-error cache for GET /m/models*, /m/glossary so the Learn pages survive a Python restart.

Role matrix (backend authoritative, the menu mirrors it)
  - Car, Market, Signals, Learn: all roles.
  - Collect a VIN (spends money, spend-capped): expert and above.
  - Dealers: superadmin, admin, expert. Staff logins (manager, sale, expert_login fields) only admin and above. Every read audited.
  - Admin area, users, settings, workers, discovery, layout, scrape and import: admin and above.
  - Ops read (training, outcomes, queue, snapshots): admin and above. Ops run (backtest, GPU job, promote pointer): superadmin. DELETE: superadmin.
  - A read-only 'viewer' role for demos is deferred (D7).

=====================================================================
4. LONG-RUNNING WORK AND RESPONSIVENESS
=====================================================================

Request classes
  1. Light and catalog routes (meta, models, glossary, leaderboard, replay, series, price, gauge, duration, pressure, maxbid, regime; 10 to 280 ms): synchronous on the loop, from memory-mapped parquet and cached rows.
  2. VIN-independent analytics (emerging 3.4 to 4.2 s, emerging/matrix, forward 1.1 s, unit outlook, duration, pressure, policy, outcomes): precomputed nightly into tables tagged with snapshot_set_id. The API reads rows. A miss enqueues a job, it never computes inline.
  3. Per-car work (vinprice 1.7 s, vinprice/estimate 6.6 s, cold fits): key K = sha(profile fields, repair, mileage, snapshot_set_id, FIT_VERSION). A hit in models.estimate_cache answers 200 at once. A miss calls ops.enqueue(kind='price.estimate', queue='estimate', dedupe_key=K), idempotent, so eight viewers asking the same thing share one job. The API waits up to 2.5 s on LISTEN/NOTIFY, otherwise answers 202 {job_id, status_url, eta_s, queue_position}. The web kit shows "Preparing the price" and polls (1.5 s backing off to 5 s, 90 s cap). If the champion fits are not loaded the answer is 202 'warming', never a verdict. 503 busy carries retry_after.

Keeping the one Python process responsive while training runs elsewhere
  (a) Training, backtests, freezes and dealers jobs are separate OS processes started by batch and gpu workers (nice 10, taskset cores 8-39). The API and the estimate workers are pinned to cores 0-7. RAM is protected by the memory guard (section 10), not by per-process caps: ulimit -v breaks torch and Arrow, and a cgroup cap through systemd-run --user is tested in P0.4 and used only if it works.
  (b) TARGET after P3.1: the API never imports torch, timesfm or sklearn-fit, and model-card live blocks read a precomputed cards_live.json. BEFORE P3.1 the unmodified library imports them (about +0.8 GB) and the actual figures are recorded, not asserted.
  (c) TARGET after P3.1: the API is read-only on data and the fit cache. BEFORE P3.1 serve-time writes still exist in the library, and are contained by pointing the stage data root at the stage copy (section 5) so they can never reach the live tree.
  (d) The store is built at startup under a lock, behind /readyz. TARGET after P3.1: unit_full (843,600 rows) loads lazily and RSS stays at or below 4.5 GB. BEFORE P3.1 expect about 8 GB (live API today 8.1 GB); record the actual.
  (e) Hot swap on promotion: the API polls the registry pointer every 30 s and on NOTIFY 'serving_changed', builds the new store side by side, swaps atomically, frees the old one. BEFORE P3.1 this is done by a platform_models shim that replaces api._latest and clears the store cache; native after P3.1. Transient memory is about double the store: the memory guard accounts for it.
  (f) Per-route-class semaphores return 429 with Retry-After instead of queueing behind the GIL.
  (g) Nest serves /api/ops/overview straight from ops.* so the monitor survives a Python outage. Because the old monitor process had the property that it keeps running when the API is dead (and the host watchdog may SIGTERM the 8 GB API first), a loopback-only fallback monitor process is kept until the native ops pages ship.

=====================================================================
5. DATA ARCHITECTURE
=====================================================================

Postgres: schemas by owner, one ledger, staging on its own cluster
  - LIVE cluster 127.0.0.1:5432 keeps db vin_central untouched until P5.0.
  - STAGE runs on its OWN cluster, 127.0.0.1:5434 (initdb in ~/platform/pg-stage, user space), database vin_central_stage, restored from the latest verified dump plus a globals dump. It is built with the hardened settings from day one (scram on TCP, 'local' not trust, socket directory in a 0700 folder), so the role isolation tests are real tests, not just grants. Creating the four roles therefore never touches the live cluster before cutover (roles are cluster-global).
  - public (owner role vin_core): the existing 21 TypeORM tables unchanged, plus source_trust (one trust order, seeded from attribute-priority.ts), views v_vehicle_profile_v1 (vehicles row plus the chosen attribute per field with source and observed_at) and v_open_lots.
  - ops (owner vin_core): job, job_event, worker_heartbeat, audit_log, service_client, schema_migrations, contract, pipeline definitions in app_settings, spend and reservation rows, view ops.v_jobs = scrape_jobs UNION ops.job.
  - models (written by vin_models and vin_batch; DDL only by the Nest runner): snapshot, snapshot_set, pointer, model_version, run, run_event, unit_catalog, vehicle_unit, unit_forecast, emerging, outcomes, leaderboard_summary, estimate_cache.
  - dealers: the 7 existing tables stay in public, owned by role vin, until P6. Then ALTER TABLE ... SET SCHEMA dealers (supported already through DEALERS_SCHEMA in export.py and dealers.service.ts) with compat views for the rollback window. Masking happens in the Nest service layer by role.
  - Roles: vin_core (owns public and ops, SELECT on models and dealers), vin_models (API and estimate workers: RW on models caches, claims jobs through SECURITY DEFINER functions, SELECT on public views only, never users, spend or ai tables), vin_batch (batch and gpu workers: RW models and dealers, SELECT on public views and lots), vin_backup (read-only dump). The old shared owner 'vin' and its committed default DSN are retired in P6.1.
  - Python issues NO DDL, with ONE named exception until P6.1: the dealers exporter (export.py) runs CREATE TABLE IF NOT EXISTS and ALTER TABLE ADD COLUMN on every run, and PostgreSQL checks ownership before the IF NOT EXISTS shortcut. Until P6.1 the dealers-nightly step therefore runs as the owning role 'vin' through a mode-600 env file (see P3.3). Table ownership is NOT transferred before P6.1, because the old exporter would then break on rollback.
  - Cluster-global roles on the LIVE cluster are created only at P5.0, after a globals dump (pg_dumpall --globals-only); the rollback note is REASSIGN OWNED, DROP OWNED, DROP ROLE.

Migrations
  - SQL files live INSIDE apps/backend (apps/backend/src/platform-db/sql/{public,ops,models,dealers}/NNNN_name.sql), copied to dist by an assets rule in nest-cli.json (not a DevOps-owned file), because the backend image and the split backend repository contain only apps/backend, deploy and docs. Role and schema bootstrap SQL lives in deploy/db/bootstrap/ (ships with the backend repo; run by the DBA, since vin_core cannot CREATE ROLE and on managed Postgres DevOps does it).
  - ONE runner: Nest MigrationsService, on the instance with DB_MIGRATE=true, under pg_advisory_lock, writing (schema, id, sha256, applied_at) to ops.schema_migrations. The 8 existing TypeORM migrations (and the 5-8 gap) are adopted by a baseline marker. A file whose first line is "-- no-transaction" runs outside the transaction (needed for CREATE INDEX CONCURRENTLY), still under the lock.
  - Services assert the contract version they need in ops.contract at boot.
  - Every change before P6 is additive and idempotent: no DROP, RENAME, type change, foreign key or unique constraint on an existing table.
  - Migration number ranges are reserved per work package (section 9).

Core-data contract (P1.2, additive only)
  - source_trust seeded from attribute-priority.ts, with the differences between Oracle's and vin-central's trust orders listed explicitly; v_vehicle_profile_v1; v_open_lots; indexes created CONCURRENTLY.
  - Reports, not constraints: the 8 orphan vehicle_attributes rows, duplicate (vin, lot_number) for Copart (3,929 rows, 3,928 distinct VINs) and (vin, stock_number) for IAAI (iaai_lots has no lot_number column).
  - VIN normalisation is NOT needed: 0 of 7,931 vehicles.vin differ from upper(vin).
  - Foreign keys, unique constraints and typed columns (sale_at, current_bid_usd, odometer_km) wait for P6.1, because a foreign key rejects new violating rows and would change DELETE behaviour for the old stack.

Files, snapshots and the model registry
  - DATA ROOT is a POSIX path: host ~/platform/data. An S3 DATA_URI is NOT part of this plan: the library hard-codes a filesystem data directory, fit pickles and parquet need rename-based atomicity, and S3 has no atomic rename. For Kubernetes the request to DevOps is a ReadWriteMany shared volume (D20). A storage abstraction is a later work package only if DevOps cannot provide it.
  - Directories are immutable once complete (.partial then atomic rename; manifest with sha256, row signature, SQL, tool, git sha): warehouse/<id>, central/<id> (training only; serving reads live views), derived/<id> (results under it), dealers/<id> (0700, PII), models/<target>/<approach>/<fit_key>.pkl plus .sha256, checkpoints/<set>, reference/<sha>, CURRENT.json.
  - Registry: models.snapshot_set(id, warehouse_id, central_id, derived_id, reference_hash, status, assertions) is the missing identity tying derived panels, price results and dealers to the same rows. models.pointer holds 'serving' and 'previous'. promote() runs gates (freshness; row-count sanity against the previous set; the golden assertions: Camry s3 $6,437; /m/lab/price Camry [XV50] 2015/120k = $6,762; resale champion blend; new champion blend_hedonic_gbm; auction champion gbm_noretail; market policy mixture_equal; 16 snapshot assertions) and flips the pointer in one transaction plus NOTIFY. Rollback is flipping back. Every number-bearing response carries snapshot_set_id and the data date.
  - Freezers: ONE library replaces snapshot.py and dealers extract.freeze: five warehouse views once, lag 2 days by default (exceptions recorded in the manifest), deterministic ORDER BY, verify(). freeze_central exports core tables to parquet in a REPEATABLE READ transaction with sha256 and per-table max(imported_at) and flags lot tables older than N days. Dealers raw is derived from the frozen set.
  - Fit keys: the new key is sha1(target, approach, dataset hash, rows, last t, FIT_VERSION, library versions); FIT_VERSION is bumped by hand and the golden suite fails CI if numbers move without a bump. Fits are loaded only from registry-listed paths after a sha256 check. A cache-write failure is logged, never swallowed. (All of this lands in P3.1; before it the library's existing source-hash key stays, which is why Phase 2 must not edit the library, section 10.)
  - Retention: warehouse 8 weekly + 3 monthly + any referenced by a champion; derived and backtests 4 newest sets; fits 3 per approach plus pinned champions; replay runs 5; ops job_event and run_event 30 days; audit 2 years; spend_events and ai_assessments forever; checkpoints/unit-min1 (1.2 GB) removed after a verified backup; nn_* kept only if champion.
  - Backups: nightly pg_dump -Fc (14 daily + 8 weekly) plus globals; weekly rsync of non-regenerable data (dealers, vincentral, reference, snapshots, storage, scraper profiles) to a second path; monthly automated restore test into a scratch cluster (:5433); WAL archiving only after the cutover restart window (Kubernetes: managed PITR).

=====================================================================
6. FRONTEND ARCHITECTURE (ONE APP)
=====================================================================

Which codebase hosts it: DECISION, with the audit evidence
  - The unified app is built from DEMAND LAB's frontend (its shell, shared/ kit, 16-pattern hash router, lazy pages with per-page error boundaries, Explain and Tour, ?lang=long layout test, i18n:check gate, WCAG tokens), living in apps/frontend-next and swapped into apps/frontend after cutover so DevOps's path, Dockerfile, nginx.conf (port 8080, /api/ proxy) and the /config.js contract stay byte-identical.
  - Why not vin-central's frontend: it has no router (state is not in the URL), four separate i18n mechanisms, one 373 kB chunk, a localStorage JWT, and 17 English-only files. It owns auth, roles and the shell today, but those are small and are re-created in src/auth.
  - Why not a fresh shell: the Lab shell already has URL-as-state, code splitting, a measured i18n gate and the explanation registry integration; a fresh shell would re-solve all of that.
  - vin-central's screens survive as modules, ported under a .vc-legacy CSS scope with a 29-token alias map and retired screen by screen.

Layout inside apps/frontend-next
  src/kit        Lab shared/ kit plus Toast, Lightbox, DataTable, JobPending, UserMenu slot
  src/shell      header, role-aware menu, 4-item bottom nav (375 px)
  src/auth       AuthProvider, LoginPage, 401/403 states, RequireRole, return-to-route
  src/features/<name>/   routes.ts, i18n/<name>.ka.ts, tests; discovered by import.meta.glob so slices never edit shared files
  legacy/vc/     ported vin-central screens under .vc-legacy

Navigation (bottom nav stays 4 items; Dealers and Admin sit in the header and user menu by role)
  #/car   (one VIN box merging CollectHero, CarEntry and the Oracle search; one validator)
  #/car/list    #/car/vin/<VIN> (Price and bid with live-bid age and listing risks; Facts and sources; Guarantee decision)    #/car/model/<unit_key>
  #/market   #/market/segment/<seg>   #/market/model/<unit_key>   #/market/listings (myauto.ge)
  #/signals    #/learn/* (hub, methods, method/<id>, words, term, test, ai, data, walk, record)
  #/dealers   #/dealers/<id>   #/dealers/groups   #/dealers/quality   (the dealer Unit page becomes a link to #/market/model/<unit_key>)
  #/admin   /admin/users   /settings   /workers   /discovery   /layout   /collect   /activity
  #/admin/ops (training)   /admin/ops/outcomes   /admin/ops/queue   /admin/ops/snapshots
  Redirects: Oracle #/<VIN> -> #/car/vin/<VIN>; :8600 / and /outcomes -> #/admin/ops[/outcomes].

Ops pages (interim, then native)
  - The legacy monitor and outcomes pages are inline HTML that call root-relative URLs (fetch('/api/overview'), '/api/outcomes/tags', nav links '/outcomes', a link to http://localhost:5173). Served under /api/m/ops/legacy/* they would hit Nest's own /api/* instead. So the Python app REWRITES them at serve time in platform_models (not in the library, which only P3.1 may edit): API base, nav links and the Demand Lab link are replaced and a base tag injected, with a test that loads each page and asserts that every fetch URL resolves with 200 through the gateway. They show inside an iframe behind admin at #/admin/ops and #/admin/ops/outcomes. The native kit port follows within two weeks of cutover (D12).

Internationalisation (merge)
  - Lab scheme: the English sentence is the key, t() and tp(); Georgian dictionaries load by dynamic import() only when lang=ka (removes about 396 kB minified from the English entry). vin-central's four mechanisms are codemodded (about 380 conversions) and its 17 English-only files externalised. html lang is set before paint; unguarded localStorage is replaced by one try/catch wrapper with one key set (vp.*).
  - Terminology is made binding BEFORE porting (docs/ka-terms-binding.md, from docs/ka-terms-review.md): bid = შეთავაზება everywhere including server text; მეთოდი = forecasting method, მოდელი = car model; one word for car; distinct words for the AI confidence percentage and the Solid/Rough/Guess grade; "guarantee decision" versus "verdict"; dealer group versus body type; polite register. Server-composed Georgian sentences move to codes plus parameters. The 1,054 [native] drafts stay flagged in the UI and listed in Admin.

Design system merge
  - BRANDING (D21, the user's decision of 2026-10-21, binding): the unified app wears VIN CENTRAL's brand, "Deep Field" (source of truth: apps/frontend/src/styles.css header comment and :root tokens, lines 1-100, and the .nav block). That means: the name "VIN Central" (wordmark plus the indigo square car mark, <title>VIN Central</title>); its colour tokens (cool paper --bg #eceef6, --card #fff, --ink #12141f, electric indigo --brand #5340d6 / dark #7b61ff, and the status vocabulary --good, --warn, --bad, --live with one meaning each, never reused for series or brand); light AND dark themes with vin-central's switching rule (system preference, data-theme override) and its "emission is semantic" rule (only live work and the verdict glow in dark); its type (Barlow Condensed display, IBM Plex Sans UI, IBM Plex Mono data, Noto Sans Georgian in every stack, self-hosted via @fontsource); its radii, shadows and the sticky blurred 56 px nav with lane-marker tabs. Demand Lab contributes STRUCTURE only (router, kit components, Explain/Tour, i18n gate, charts): the kit's token names are re-pointed to the Deep Field values, not the other way round. Chart categorical colours must not reuse the brand indigo or a status colour and are validated (light and dark) with the dataviz validator on the host. Work package P2.10 (Brand foundation) applies this to apps/frontend-next before any Phase 3 screen is ported; every Phase 3 port is reviewed against it.
  - Demand Lab's kit components are the system (restyled to the brand above). vin-central's styles.css is mapped by the 29-token alias map under .vc-legacy and shrinks as screens are converted. Duplicated components collapse into the kit: VIN input 3 to 1, money formatters 8 to 1 (kit fmt), theme handling 3 to 1, Term/Tip/Drawer/Fold/icons into kit equivalents. Dead code (2,712 Lab lines; Oracle frontend retired/) is deleted after a route-reachability check.

Explanations everywhere
  - One registry (model_cards.py: 65 cards, 61 terms, en+ka), extended with vin-central's 18 trade terms and the AI-report vocabulary, served by /api/m/models, /api/m/models/{id}, /api/m/glossary with ETag. Every number is a kit Num, every term a GlossaryTerm or InfoTip, in Dealers and Admin too; a CI check fails a route with no explain mapping.

Build and serve
  - One vite build on the host (node 22, ~/envs/apps) with route-level lazy chunks; target entry chunk at most 250 kB gzip for English (record the actual). Nest ServeStatic on the host replaces three Vite dev servers (frees about 0.73 GB).
  - Browser tests: pin @playwright/test to the version matching the chromium already on the host (playwright 1.47.0, chromium-1134 in ~/.cache/ms-playwright, libraries in ~/envs/chromelibs via LD_LIBRARY_PATH), because there is no sudo to install browser libraries. Screenshots are copied to the laptop with scp for a human review (Georgian typography cannot be judged from files on the host).

=====================================================================
7. DEPLOYMENT ARCHITECTURE
=====================================================================

Host today (no docker, no sudo, user-space Node 22 and Postgres 16, Python 3.14 venv)
  - One manifest, two renderers: deploy/services.yaml describes every service (image, command, port, env key NAMES, resources, probes, queue, replicas). tools/gen-host.py renders supervisor config and bin scripts for the host; tools/gen-helm-values.py renders values for Kubernetes. The host is therefore a faithful staging copy of the Kubernetes layout.
  - Host tree: ~/platform/{releases/<label>/{platform,lab}, current-stage -> releases/<label>, data, env/*.env (mode 600), bin, run, logs, backups -> ~/backups, baseline, locks, rollback, pg-stage}. The live trees ~/VIN-Intelligence-Platform-Docs, ~/vin-demand-lab and ~/vin-oracle are NEVER rsync targets after Phase 0.
  - Every platform process is started with an environment variable VIN_PLATFORM_ROLE=<api|estimate|batch|gpu|tailer|supervisor|redirector|edge-guard>. The host watchdog is updated (P0.8) to pause or kill only roles batch and gpu, and never the API, the estimate workers, supervisord or redirectors.
  - cron (user crontab, installed only by tools/cron-install.sh): @reboot ~/platform/bin/up, every minute bin/ensure, 01:30 pg-backup, weekly data rsync, daily logrotate. Business schedules live in Nest only, so Kubernetes and the host behave the same.
  - The laptop reaches stage through its own ssh tunnel script (tools/stage-tunnel.sh, ports 3101 and 3201). The existing live tunnel script is not changed, so live ports are never dropped for stage work.

Workers (all non-user-facing)
  estimate x2  claims queue 'estimate'; triggered by the Python API on a cache miss; continuous; cores 0-7; 1.3 to 2 GB each plus the library and datasets (record actual before P3.1).
  batch x1     queue 'batch'; triggered by the Nest scheduler DAG or an admin; nightly (Asia/Tbilisi): 02:00 freeze warehouse, 02:05 freeze central, 02:10 derive chain (spells, panel, supply, backtests market and segment [+supplyfc], outcomes --write-policy, cards_live.json, unit forecasts, pointer promotion), 02:45 vinprice warm (only if code or data changed), 03:00 dealers-nightly (extract, profiles, recs, lots, briefs, export; skipped if the freshness gate fails), 05:30 freshness gate; weekly Sunday 03:00 full vinprice backtest; nice 10, cores 8-39, 4 to 8 GB; a 'demo hold' flag pauses it.
  gpu x0-1     RTX 4000 Ada (Kubernetes GPU pool); queue 'gpu'; superadmin on demand from the Ops screen (unit sweep, nn and foundation fits, recsys replay about 40 min); one job at a time, 19 GB GPU; the watchdog may SIGSTOP it at 85 C. Never on the laptop.
  scrape xN    vinworker; host (Copart, IAAI, myauto) or the office machine (AutoHelperBot, capability office-vpn); claims over HTTP /api/worker-api with a capability filter; lease 15 min, heartbeat 60 s; intervals from app_settings.workerSchedules (all default disabled); 1 core, 1.5 GB chromium.
  tailer       tiny process tailing progress.jsonl into models.run_event until jobs write events directly.
  In Nest (leader under pg_advisory_lock): discovery hourly, scheduler tick and lease reaper each minute, AI-assessment recovery sweep, retention pruning.

Kubernetes (DevOps owns; the plan sends requests, never edits their files)
  - vincentralfrontend-cai: image builds apps/frontend (node 22, nginx on 8080, /api/ proxy to vincentralbackend-cai:8080), unchanged template. Until P6.2 DevOps's CI builds the OLD apps/frontend, so before cutover a build check for apps/frontend-next is added to the monorepo CI.
  - vincentralbackend-cai: Nest, 2 identical replicas. The leader lock and advisory-locked migrations remove the scheduler-release split. The cai chart defaults SCHEDULER_ENABLED to true when unset, so the leader lock must land (P2.4) and be verified before ANY multi-replica release; replica, probe and scheduler defaults are confirmed with DevOps first.
  - vincentralmodels-cai: NEW fourth repo and release (vin_central_models), python 3.14 image pinned to the host lock, ClusterIP, no ingress, readiness /readyz, 4 to 5 GB request and 10 GB limit before P3.1 tuning (record actual), no GPU.
  - Workers: models-estimate (2), models-batch (CronJob or Deployment), models-gpu (GPU pool), scraper-worker (existing automation repo, node pool 'workers'; AutoHelperBot only on an office-VPN node).
  - Postgres: managed 16 with the four schemas and roles from deploy/db/bootstrap (DBA-run), at least 1 GB (not 39 MB), PITR; pgvector NOT requested. Data: a ReadWriteMany shared volume for the data root (D20) and the existing media bucket. ClickHouse egress 10.25.0.114:8123 from batch and gpu pods only. Vault paths test|prod/vin-central/{backend,frontend,automation,models}.
  - Not requested any more: RabbitMQ, Drive, pgvector, price-engine-in-Nest, S3 bucket for the data root.
  - Env key names by service (values never printed): api = PORT HOST DATABASE_URL JWT_SECRET JWT_EXPIRES_IN COOKIE_SECURE COOKIE_NAME MODELS_URL ASSERTION_PRIVATE_KEY ASSERTION_KID SERVE_WEB_DIR SCHEDULER_ENABLED DB_MIGRATE APIAUCTIONS_* CARFAX_* ANTHROPIC_API_KEY AI_* STORAGE_* S3_*; models = PORT HOST DATABASE_URL_MODELS PYTHON_TRUSTED_KEYS DATA_ROOT FIT_VERSION NEST_URL SERVICE_TOKEN VINPRICE_WARM VIN_ORACLE_URL VIN_PLATFORM_ROLE; batch and gpu = DATABASE_URL_BATCH MARKET_DB_* (freeze jobs only) DATA_ROOT; scrape = BACKEND_URL SERVICE_TOKEN COPART_* IAAI_*. Every service fails fast at boot on missing secrets (no 'dev-only-change-me').
  - Observability: X-Request-Id minted at the gateway and carried into Python, job rows and worker logs; one JSON log line per request {ts, rid, user, role, route, status, ms, cache|job, snapshot_set_id}; /api/health/ready (db, migrations current, models ready, queue depth and oldest age, worker heartbeats, serving snapshot age, last backup age); /metrics on the service port (not routed by ingress).

=====================================================================
8. HOW EACH CURRENT PRODUCT MAPS IN
=====================================================================

  vin-central backend      KEPT, becomes THE Nest API (new modules gateway, audit and ops, platform-db runner; hardened auth and main.ts; jobs; dealers masking).
  vin-central scrapers     KEPT as workers with a capability and lease claim.
  vin-central frontend     code retired; screens survive as modules; its image, nginx, entrypoint and /config.js stay.
  Demand Lab backend       library KEPT; api.py's 31 routes MOUNTED unchanged at /m/lab through app.include_router (no handler edited, so no clash with the other session's edit of vinprice/targets/new.py and no fit re-key); monitor, outcomes and progress become /m/ops plus models.run; the dealers pipeline becomes batch jobs; analyst and narrate routes are not exposed.
  Demand Lab frontend      BECOMES the host app.
  VIN Oracle backend       DISSOLVED. Its unique logic (VIN answer, listing risks, live-bid decision with mandatory bid age, resolve via v_vehicle_profile_v1) becomes router /m/vin. Deleted: myauto.py, price_path.py, duplicate forecasts price/volume/pressure, duplicate top-level max_bid, match.to_unit and _card_basis, the NOT_A_CAR blacklist (CAR_MAKES wins), model and glossary pass-throughs, SQL with upper(vin).
  VIN Oracle frontend      DISSOLVED into the Car page; the @dl alias, port 5180 and retired/ are deleted.
  Monitor :8600            becomes /m/ops plus Admin Ops pages; a loopback-only fallback process remains until the native port.
  Price-engine package     stays the golden source for acceptance tests; reference files are registered by sha256.
  Not carried              RabbitMQ, pgvector, Drive/GDRIVE_*, price-engine-in-Nest, docker-compose.local-ai.yml, Dockerfile.ai, the old language-model routes (/api/narrate, /api/analyst/break; the assistant replaces them, rule 15).

  Max-bid: ONE function. /m/vin and /m/lab/vinprice show the vinprice champion basis as the headline (what both live Car pages show today, so demo numbers do not move) with the price-engine figure beside it as a labelled reference; /m/lab/maxbid returns the same function plus the engine reference. This needs the economics owner's sign-off (D4). The auction target stays flagged "not validated" while it has no champion (92 truth rows, 0 splits).

=====================================================================
9. PHASED BUILD PLAN WITH EVERY WORK PACKAGE
=====================================================================

Execution conventions (apply to every work package)

  - Source of truth for code is the laptop; execution and measurement run ONLY on the host (ssh -o BatchMode=yes -o ConnectTimeout=10 $VIN_HOST). If ssh fails, wait in a loop; never fall back to the laptop. Long steps are detached (setsid nohup, pid file and exit file) and polled.
  - Code reaches the host ONLY through tools/sync-stage.sh into ~/platform/releases/<label>/. It refuses the live mirrors. Exceptions: P0.2, P0.3 and P0.8 (named files, backed up first).
  - Verification harness: tools/ci-host.sh <package|all> runs the package's commands on the host and writes ~/platform/logs/ci/<pkg>.<ts>.exit and .log. "Verified on host" means that harness plus the named probes.
  - Live-untouched check: tools/stage/live-untouched.sh lists files under the live trees and the live data root newer than the Phase 0 marker and fails if any exist. It runs at every phase gate.
  - Ownership: every directory or file is owned by exactly one work package per phase. Shared files have one named integrator per phase: apps/backend/src/app.module.ts, main.ts, package.json and package-lock.json are edited only by the integrator (P0.2, then P2.2, then P3.5). Other packages add self-registering modules and hand the integrator a one-line import list and a dependency list; the integrator runs npm ci on the host to prove the lock. Frontend feature directories self-register through import.meta.glob. Shared Python code in demand-lab is edited only in P3.1.
  - Migration number ranges are reserved: ops and models 0001-0099 P1.1; public 0001-0099 P1.2; ops 0100-0199 P2.4; 0200-0299 reserved for Phase 3; ops 0300-0309 the chat assistant (sp-chat1).
  - Every work package ends with: files left on a work branch for the user's own session to commit (workers never commit, revert, reset or stash), a rollback note in ~/platform/rollback/<WP>.md, and a green exit file.
  - Estimates are engineer-days for one experienced worker. Phase wall times assume the stated parallelism.
  - Facts the plan relies on that were measured by the feasibility review and must be re-recorded at the start: the live Python API uses about 8.1 GB, Oracle 2.3 GB, monitor 0.4 GB, the three Vite servers 0.73 GB, Nest 0.16 GB; the host has 61 GB RAM (about 49 GB available), an idle GPU and 1.6 TB disk; egress to npm and PyPI works.

---------------------------------------------------------------------
PHASE 0. SAFETY AND STAGING SCAFFOLD  (about 6 elapsed days, about 10 engineer-days; live touched only where marked LIVE)
---------------------------------------------------------------------

P0.0 Secret provisioning (owner: the USER, 0.5 d; before P0.4)
  Goal: the new services get the secrets they need without any worker reading or printing a value.
  Deliverables: the user creates ~/platform/env/*.env (mode 600) on the host for: stage database role passwords, the stage JWT secret and INTERNAL assertion keypair, service tokens, the ClickHouse read-only credential (only for batch freeze jobs), and the dealers DSN for the owning role. Either the user writes them, or approves a specific cp of the ClickHouse credential file without anyone reading it. Random service secrets are generated by openssl rand redirected into a 600 file (stating that this is what happens). PEM keys are stored base64 on one line. Stage keys for APIAUCTIONS, CARFAX and ANTHROPIC stay BLANK. A list of key NAMES per file is committed in deploy/CONFIG.md (names only).
  Owns: ~/platform/env/** (user). Deps: none.
  Accept/verify: ls -l shows 600; a names-only listing matches deploy/CONFIG.md; grep of the repository and logs finds no values. Note: the Vault build bakes secrets into images, so Kubernetes secrets are a DevOps matter (section 7).

P0.7 Baseline capture (do FIRST, 1.5 d; read-mostly)
  Goal: freeze what the live demo returns today as the parity oracle for the whole project.
  Deliverables: tools/baseline/{capture.sh, compare.py}; ~/platform/baseline/{ports.txt, rss.txt, health/*.json, routes/*.sha256+json (all 31 Lab routes with FIXED arguments), golden_camry.json, vins100/*.json, latency.csv, git-status per repo, data-tree-before.txt, data-tree-after.txt}.
  Determinism: estimate._as_of uses pd.Timestamp.now() when as_of is empty, so Oracle's /api/vin (which has no as_of parameter) and any call without as_of move daily. The capture therefore passes an explicit as_of (the baseline date, recorded) on the Lab path (/api/vinprice accepts it), compares Oracle's results through /api/vinprice with the same as_of, and the new /m/vin has an as_of parameter from its first version. The old Oracle endpoint is compared through that path, not byte for byte.
  Honest side effects: some routes write live caches (/api/models?cards=true adds about 0.8 GB RSS and 2.9 s; /api/models/{id} may start a thread that writes backtest/price_grid.json; /api/ai/evidence writes outcomes_<tag>.json), and those writes change the mtimes that freshness checks use. capture.sh pre-warms the writing routes ONCE, off-hours, checksums the data tree before and after, and records exactly which files changed. This is called read-mostly, not read-only.
  Owns: tools/baseline/**, ~/platform/baseline/**. Deps: none. Concurrency 1, nice 10, off-hours, about 100 lookups (the 600-VIN set is captured later in P4.3).
  Accept/verify: two captures give identical hashes for the deterministic routes; golden Camry equals the project values (s3 $6,437; price central $6,762; champions blend, blend_hedonic_gbm, gbm_noretail); live p95 unchanged during capture; the data-tree diff lists only the known writes.

P0.1 Backups (2 d; no Postgres restart)
  Goal: the first backups the platform has ever had, with a tested restore.
  Deliverables: tools/backup/{pg-backup.sh, data-backup.sh, restore-test.sh, prune.sh}; ~/backups/{pg,data,restore-tests}; cron fragment ~/platform/cron.d/10-backup.cron installed by tools/cron-install.sh (the ONLY thing that edits the user crontab). pg_dump -Fc of vin_central plus pg_dumpall --globals-only (01:30 nightly; 14 daily + 8 weekly). data-backup rsyncs non-regenerable items: data/{dealers,vincentral,reference,snapshots,derived,migrate}, apps/backend/storage, ~/scraper-profiles, apps/scrapers/.pw-profile* (all 0700; never leaves the host except by decision D3); it excludes checkpoints (4.5 GB, regenerable) and node_modules. restore-test.sh restores the latest dump into a SCRATCH CLUSTER on :5433 (initdb in ~/scratch, destroyed after) and compares per-table row counts, users and ids with live, so no scratch database is ever created on the live cluster.
  Owns: tools/backup/**, tools/cron-install.sh, ~/backups/**, ~/platform/cron.d/10-backup.cron. Deps: P0.0.
  Accept/verify: a dump exists; restore-test passes with identical counts (vehicles 7,931; vehicle_attributes 77,221; users 6; dealer_recommendations 88,214); cron fires once (backup.log); du of ~/backups recorded; a second full run is incremental; the dump holds password hashes, so it stays 0600 on the host.

P0.8 Watchdog allow-list (0.5 d; LIVE host script, reversible; before any stage worker starts)
  Goal: the new Python programs are not mistaken for killable "jobs".
  Why: host ~/watchdog.sh treats any user process whose command line matches python (except uvicorn, demandlab.monitor, watchdog, vite, dist/main) as a job; at CPU 90 C it SIGSTOPs the busiest job and below 4 GB free it SIGTERMs the largest. Estimate workers, supervisord, redirectors and a stage API not launched with the literal word uvicorn would all qualify.
  Deliverables: host ~/watchdog.sh (original saved as .orig) and its laptop copy tools/server-watchdog.sh changed so that a process whose /proc/<pid>/environ has VIN_PLATFORM_ROLE in {api, estimate, tailer, supervisor, redirector, edge-guard} is never paused or killed, and roles {batch, gpu} are the only ones paused or killed among platform processes; the existing logic for unmarked processes is unchanged. The watchdog is restarted in the D1 window (a few seconds, no effect on the apps).
  Owns: host ~/watchdog.sh, tools/server-watchdog.sh. Deps: P0.1.
  Accept/verify: a dry-run mode lists which pids it would pause or kill under a simulated hot or low-memory condition: marked api and estimate processes are absent, a marked batch process is present, unmarked behaviour is unchanged; rollback = restore .orig and restart it.

P0.3 Account and secret hygiene (1 d; LIVE data change needs D2; runs before P0.2 and ships in the same single rebuild)
  Goal: remove the committed-password superadmin path and fail-open defaults.
  Deliverables: tools/hygiene/deactivate-dev-users.sql (is_active=false for the three @local.test users, prints a before and after of the users table without hashes; reversible); apps/backend/scripts/seed-dev-users.js refuses unless APP_ENV=local and not on a host; auth.module.ts and jwt.strategy.ts fail fast when JWT_SECRET is missing or equals the old default; timing-safe worker token compare in worker-jobs.controller.ts (one function); chmod 600 on every .env on the host; tools/sync-server.sh excludes .env*, .pw-profile* and scraper-profiles and refuses to write into a live mirror unless ALLOW_LIVE_SYNC=1 is set (the refusal explains that a sync re-keys the live fits and hot-reloads the live Vite servers, D19); a list of key NAMES that must be rotated (including the key fragment printed in the audit transcript).
  Owns: tools/hygiene/**, apps/backend/scripts/seed-dev-users.js, apps/backend/src/auth/auth.module.ts, apps/backend/src/auth/jwt.strategy.ts, apps/backend/src/workers/worker-jobs.controller.ts, tools/sync-server.sh. NOTE: these three Nest files are a Phase 0 baseline only; from Phase 2 P2.2 owns jwt.strategy.ts and worker-jobs.controller.ts (cookie extraction and scoped tokens must edit them).
  Deps: P0.1, P0.7. Verify: ls -l shows 600; old dev logins return 401; real superadmin login works; booting with JWT_SECRET unset exits non-zero in a scratch run; baseline unchanged.

P0.2 Exposure closure and API bind (1 d; LIVE; one announced 2-minute window, D1; integrator for Phase 0)
  Goal: nothing listens on all interfaces; measured before and after.
  Deliverables: tools/probe-exposure.sh (host: ss -ltn per port; from the laptop over the VPN: nc and curl to 3001, 8600, 5190, 3101, 8199 with results saved; also reports the second interface 16.1.15.2/30 from the host side, which the audit did not probe); apps/backend/src/main.ts reads HOST (default 0.0.0.0 so DevOps is unaffected) and listens on it; host ~/start_monitor.sh passes --host 127.0.0.1 (original saved as .orig); the Nest start line sets HOST=127.0.0.1. One single rebuild also carries P0.3's patches.
  Owns: apps/backend/src/main.ts, tools/probe-exposure.sh, host ~/start_monitor.sh. Deps: P0.1, P0.7, P0.3.
  Verify on host: build first in a scratch copy (~/platform/scratch/api-build, npx nest build), then replace dist and restart ONLY the API and the monitor; ss shows 127.0.0.1:3001 and 127.0.0.1:8600; login and a vehicle list work through the laptop tunnel on 5190 and 3001 (the Vite proxy target is confirmed to work with IPv4-only binding; binding '::' is NOT acceptable, so the proxy target is set to 127.0.0.1 in the stage config only); baseline compare unchanged; rollback = restore .orig script and previous dist, restart.

P0.4 Staging scaffold (3 d)
  Goal: a place to build everything side by side that cannot touch the demo, with its own database cluster.
  Deliverables: tools/sync-stage.sh (rsync to ~/platform/releases/<label>/, refuses live paths, excludes .env*, data, node_modules, .git); tools/ci-host.sh; tools/stage/{up,down,status,ensure,live-untouched}.sh with port guards (check ss first; refuse to bind a live port unless CUTOVER=1); tools/stage/ports.env; tools/stage-tunnel.sh (new separate ssh tunnel for 3101 and 3201; the live tunnel script is untouched); supervisord in ~/platform/venv-tools with an empty program set; ~/platform/{env,run,logs,data,locks,rollback}.
  STAGE CLUSTER: initdb ~/platform/pg-stage on 127.0.0.1:5434 with scram on TCP, 'local' not trust, unix_socket_directories in a 0700 folder, shared_buffers sized in the plan; restore the latest dump and the globals dump into vin_central_stage; then sanitise: cancel every pending scrape_jobs row, set app_settings.workerSchedules all disabled, spend caps unchanged, API and scraper keys blank.
  STAGE DATA ROOT ~/platform/data built with cp -a from the live data root: derived, vincentral, reference, snapshots AND the champion fit set (results/models) so the stage starts with 0 refits (about 0.6 GB plus fits; record the size). No checkpoints, no dealers raw.
  MEMORY GUARD: tools/stage/memguard.sh polls MemAvailable every 10 s, warns below 20 GB and stops stage processes (batch and gpu first) below 12 GB, long before the watchdog's 4 GB threshold. Deliverable also includes a test of systemd-run --user --scope -p MemoryMax=... on the host; the plan relies on RSS caps only if that works (ulimit -v is not used: it breaks torch and Arrow).
  Owns: tools/sync-stage.sh, tools/ci-host.sh, tools/stage/**, tools/stage-tunnel.sh, host ~/platform/** (except baseline, backups, cron.d, env). Deps: P0.1, P0.0.
  Verify on host: sync-stage.sh --dry-run against a live path is refused; status shows nothing bound on 3101 and 8199; stage DB row counts equal the backup; stage data root sha256 equals live for the copied files; memguard stops a dummy 'stage' process when MemAvailable is simulated low; disk and RSS recorded.

P0.5 Edge-guard (optional; built but OFF on live; 1 d)
  Goal: a ready switch that puts auth in front of the unauthenticated live UIs and APIs if the host turns out to be reachable beyond the tunnel.
  Deliverables: tools/edge-guard/ (a reverse proxy of about 100 lines with HTTP Basic against a hashed credentials file; one spare port forwarding to a given loopback port), tested on stage ports only, started with VIN_PLATFORM_ROLE=edge-guard. Enabling it on live ports means moving the live listeners and is D5 (recommended: not enabled).
  Owns: tools/edge-guard/**. Verify: denies without credentials (401), allows with them, streams a 5 MB response.

P0.6 Repository hygiene (documents and ignore files; 1 d; commits are made by the user's own session)
  Deliverables: .gitignore additions in vin-demand-lab for backend/data/{dealers,vincentral,migrate,checkpoints}; vin_central.dump moved out of the laptop working trees to ~/backups/pg on the host; docs/migration/commit-plan.md listing the exact path groups to commit in each of the three repositories (86 dirty paths in demand-lab, 18 in oracle, untracked dealers, test and tools in vin-central) with a one-line message each; docs/devops-owned-files.md plus deploy/devops-owned.sha256 (checksums of DevOps's Dockerfile, nginx.conf, docker-entrypoint.d, .gitlab-ci.yml in all three apps).
  Owns: vin-demand-lab/.gitignore, docs/migration/**, deploy/devops-owned.sha256. Verify: git check-ignore passes on the four paths; the checksum script passes on a clean tree.

PHASE 0 EXIT GATE
  (1) restore test green; (2) ss and probe show no listener on 0.0.0.0 except sshd; (3) baseline compare unchanged and live-untouched.sh clean; (4) stage cluster, DB and data exist with parity to live; (5) dev logins dead; (6) watchdog dry-run correct; (7) a rollback note for every LIVE change. User-facing change: two one-minute restarts and a watchdog restart.

---------------------------------------------------------------------
PHASE 1. SPINE ON STAGING  (about 8 elapsed days, 6 parallel packages; live untouched)
---------------------------------------------------------------------

P1.1 Database spine (3 d)
  Goal: roles, schemas, ledger and the new tables on vin_central_stage.
  Deliverables: deploy/db/bootstrap/{roles.sql, schemas.sql} (vin_core, vin_models, vin_batch, vin_backup, grants; DBA-run); apps/backend/src/platform-db/** (MigrationsService, advisory lock, ops.schema_migrations, baseline marker adopting the 8 TypeORM migrations and the 5-8 gap, ops.contract, "-- no-transaction" file mode); apps/backend/src/platform-db/sql/{ops,models}/**: ops.job, job_event, worker_heartbeat, audit_log, service_client, v_jobs; SQL functions ops.enqueue, claim, heartbeat, complete, fail, cancel (SKIP LOCKED, leases, attempts, dedupe_key unique per live job, capability array); models.snapshot, snapshot_set, pointer, model_version, run, run_event, unit_catalog, vehicle_unit, unit_forecast, emerging, outcomes, leaderboard_summary, estimate_cache; nest-cli.json assets rule so the SQL reaches dist; db/expected.json.
  Owns: deploy/db/bootstrap/**, apps/backend/src/platform-db/**, apps/backend/nest-cli.json. Deps: P0.4.
  Verify on host: apply to stage twice (idempotent); information_schema matches db/expected.json; a build of the backend image context (apps/backend only) contains the SQL under dist; vin_models cannot SELECT users, spend_events or ai_assessments (a real test, because the stage cluster uses scram and a non-trust hba); ops.claim concurrency test with 20 parallel claimers (no double claim; an expired lease requeues; attempts increments).

P1.2 Core-data contract migrations (2 d; pure additive)
  Goal: one trust order and one profile view; data-quality reports.
  Deliverables: apps/backend/src/platform-db/sql/public/**: source_trust (seeded from attribute-priority.ts, with the Oracle versus vin-central differences listed), v_vehicle_profile_v1 (with observed_at), v_open_lots, upper-case vin indexes where useful, indexes created CONCURRENTLY in no-transaction files; docs/data-dictionary.md with PII classes; docs/data-quality-report.md (the 8 orphan attribute VINs; duplicates for Copart (vin, lot_number) and IAAI (vin, stock_number); collection_runs discovery no-op counts). NO foreign keys, NO unique constraints, NO typed columns, NO VIN normalisation (all deferred to P6.1; see section 5). Discovery no-op pruning is a Nest retention job (P2.4), not a migration.
  Owns: apps/backend/src/platform-db/sql/public/**, docs/data-dictionary.md, docs/data-quality-report.md. Deps: P1.1.
  Verify: EXPLAIN shows index use for "vin = $1" on v_vehicle_profile_v1; on 500 VINs the view's picked fields equal the vehicles row; source_trust seed equals the TypeScript lists (generated check); rerunning the migration changes nothing.

P1.3 Registry adoption and pointer (2 d)
  Goal: every existing data directory is a registry row with sha256; one 'serving' pointer.
  Deliverables: apps/models/platform_models/registry/** (adopt.py scans the stage data root: snapshots x4, derived, vincentral, reference, results/models fits, checkpoints metadata only; writes models.snapshot, snapshot_set, model_version; CURRENT.json writer; promote() with the golden gate; rollback()). Python only, no demandlab edits.
  Owns: apps/models/platform_models/registry/**, apps/models/pyproject.toml (extras serve|batch|gpu). Deps: P1.1, P1.4.
  Verify: snapshot_set #1 equals the live serving set (derived 2026-10-11T09-07Z, vincentral 2026-10-19T00-56Z, reference hash); sha256 recomputation matches; the promote gate runs the golden assertions on stage and fails if one is altered; pointer flip and flip-back work.

P1.4 Python environment, staged lab copy and test runner (3 d)
  Goal: reproducible numerics, a library copy that can never reach the live tree, and a single test entry.
  Why: on the host the venv has demandlab installed as an EDITABLE project pointing at ~/vin-demand-lab/backend, and config.py computes DATA_DIR = BACKEND_DIR/'data' with no environment override. A venv rebuilt from a plain pip freeze would carry that pointer, and every stage process would resolve its data, fit pickles, caches and .lock files in the LIVE tree.
  Deliverables:
   - ~/platform/venv-models built from the host's pip freeze (Python 3.14.4, torch cu130, sklearn 1.9.1) as apps/models/requirements.lock plus hashes, with the editable demandlab line REMOVED and with pyjwt and cryptography added on purpose (the only additions; recorded).
   - STAGED LAB COPY: the library code is taken with cp -a from the HOST's live mirror (not from the laptop, which the other session is editing) into ~/platform/releases/<label>/lab/backend/demandlab, installed by PYTHONPATH precedence. Its backend/data is a SYMLINK to ~/platform/data (the stage copy). The per-file sha256 of the 13 modules hashed into the fit key (price, scoring, targets, modelnames, estimate and the rest; list generated from estimate.py) is recorded and must equal the live mirror's; this is a precondition of every later Phase 2 package.
   - A startup assert in platform_models: demandlab.__file__ resolves under ~/platform/releases and os.path.realpath(demandlab.config.DATA_DIR) starts with ~/platform/data, else exit.
   - A test runner apps/models/tests/legacy_runner/ that runs each existing script-style test file as a subprocess and parses its 'ok' and 'failures' printer (no edits to demand-lab tests); tools/ci/models.sh.
  Owns: apps/models/requirements.lock, apps/models/tests/legacy_runner/**, tools/ci/models.sh, the staged lab copy under ~/platform/releases/*/lab. Deps: P0.4.
  Verify: in the new venv the 248 test functions and 3 Oracle tests give the same results as logs ~/logs/demo_test_*.log; the golden numbers reproduce; pip freeze equals live apart from the recorded changes; the live-untouched check shows no write after a full test run; a deliberate attempt to start with the editable path or an unsymlinked data dir fails the startup assert.

P1.5 Contracts (2 d)
  Goal: frontend and backend work in parallel without waiting; algorithm choices made once.
  Deliverables: docs/contracts/{identity-assertion.md (ES256, claims, kid rotation, decided here, no fallback), route-policy.json (draft), error-and-states.md (401 auth, 403, 429, 503 busy, 202 pending and warming), jobs-202.md, answer-contract.md (one verdict contract; snapshot_set_id and data date on every number; bid-age fields; as_of parameter), openapi stubs for /api/m/*, access-matrix.md}; deploy/CONFIG.md (key names per service; cookie names per environment); docs/ka-terms-binding.md (rules of ka-terms-review.md made binding).
  Owns: docs/contracts/**, deploy/CONFIG.md, docs/ka-terms-binding.md. Deps: none.
  Verify: JSON schemas validate sample payloads captured by P0.7; reviewed by the user (D4, D11 recorded).

P1.6 DevOps package, early draft (1.5 d; documents only; nothing is sent without D8)
  Deliverables: deploy/services.yaml; tools/gen-host.py (renders supervisor config and bin scripts, setting VIN_PLATFORM_ROLE) and tools/gen-helm-values.py; deploy/DEVOPS-PLATFORM.md: the request (4th project vin_central_models; ClusterIP, no-ingress release; GPU pool; ReadWriteMany volume for the data root instead of an S3 bucket; ClickHouse egress; CI include; NetworkPolicy; PITR; DB at least 1 GB; DBA-run role bootstrap; key rotation means rebuilding both images; remove the RabbitMQ, Drive, pgvector and price-engine-in-Nest asks; questions about replica, scheduler and probe defaults of the cai chart).
  Owns: deploy/services.yaml, deploy/DEVOPS-PLATFORM.md, tools/gen-*.py. Verify: gen-host.py output starts a supervisor on stage with a no-op program; the files list exactly the env key NAMES (grep finds no values).

P1.7 Hardening rehearsal on the scratch cluster (1 d)
  Goal: rehearse the changes P6.1 will make to the LIVE cluster, which the stage cluster does not cover.
  Deliverables: tools/pg-rehearsal/** (initdb on :5433 in ~/scratch; restore the LIVE dump with live-like trust settings; apply the hardened pg_hba (scram on TCP, 'local' not trust, socket directory in a 0700 folder); rotate 'vin' and the app roles; start the old Oracle and the stage services against it to see exactly what breaks); docs/runbooks/pg-hardening.md.
  Owns: tools/pg-rehearsal/**, docs/runbooks/pg-hardening.md. Verify: every NEW service connects after the change; the old Oracle is shown failing with its committed default DSN (the reason rotation waits for P6.1); the superuser backup path still works.

PHASE 1 EXIT GATE: stage DB migrated twice cleanly; snapshot_set #1 promoted on stage; venv lock and staged lab copy reproduce the golden numbers with the startup assert passing; contracts reviewed; live-untouched clean; baseline compare unchanged.

---------------------------------------------------------------------
PHASE 2. THE DOOR, THE MERGED PYTHON APP, THE SHELL  (about 15 elapsed days, 10 packages; stage only)
---------------------------------------------------------------------

Sequencing: P2.2 goes first (3 days) because it owns the shared Nest files and cookie auth; P2.1, P2.3 and P2.4 start together with it but are verified after it; P2.5 to P2.9 run in parallel. Phase 2 acceptance figures for the UNMODIFIED library are RECORDED, not asserted: the numeric targets (RSS 4.5 GB, no torch, native hot swap, 1.5 s single lookup) belong to P3.1 and P4.2.

P2.2 Session and platform hardening (integrator for Phase 2, 3 d; FIRST)
  Deliverables: cookie vc_session_stage on stage (configurable COOKIE_NAME) plus CSRF header X-VC-Csrf, Bearer retained; throttler on /auth/login (5 per minute per IP and email, lockout) and 120 per minute on /api/m; body limit 1 MB except /api/worker-api/complete (50 MB); @nestjs/serve-static for SERVE_WEB_DIR with SPA fallback only for non-/api paths and Cache-Control matching nginx.conf; scoped hashed service tokens (ops.service_client) replacing the shared worker token (old token accepted behind a flag); registration of P2.1, P2.3 and P2.4 modules; ALL dependency changes for Phase 2 in apps/backend/package.json and package-lock.json (serve-static, throttler, cookie-parser, any proxy library), proven by npm ci and a build on the host.
  Owns: apps/backend/src/auth/**, apps/backend/src/main.ts, app.module.ts, apps/backend/src/common/**, apps/backend/src/workers/worker-jobs.controller.ts (token handling only; P2.4 owns the claim path in other files of workers/**), apps/backend/package.json and package-lock.json. Deps: P1.1, P1.5.
  Verify: login via cookie at :3101; a POST without the CSRF header is rejected; the 6th bad login in a minute is rate-limited; a 2 MB body to /api/auth/login gets 413; disabling a user logs them out within 10 s through the gateway too; the stage cookie is ignored by the live :3001; npm ci succeeds on the host.

P2.1 Nest gateway (4 d)
  Goal: authenticated /api/m/** proxy with a route table that first points at the LIVE old Python services.
  Deliverables: apps/backend/src/gateway/** (streaming proxy; access.ts policy table; ES256 identity signer; per-user concurrency and class timeouts; request id; stale-on-error cache for registry GETs; gateway.routes.json: day 1 /m/vin/** -> http://127.0.0.1:8110 and everything else -> http://127.0.0.1:8099 through a translator that maps /m/lab/X to /api/X; the old services ignore the identity header; it is hot-flippable by changing one line); scripts/gen-access.ts producing a COMMITTED apps/frontend-next/src/auth/access.generated.ts, with a drift check in the monorepo CI (so the split frontend repo needs nothing from the backend).
  Owns: apps/backend/src/gateway/**, apps/backend/scripts/gen-access.ts. Deps: P1.5, P2.2 for verification.
  Verify on host: through :3101 with cookies for each role, /api/m/lab/vinprice for the golden Camry (with the baseline as_of) equals the baseline byte for byte after removing the request id; an expert gets 403 on /api/m/ops; no Authorization or Cookie reaches upstream (checked with a tiny echo upstream); 3 in flight, the 4th is queued or 429.

P2.3 Audit, ops read, health (2 d)
  Deliverables: apps/backend/src/{audit,ops,health}/**: ops.audit_log writer (VIN and dealer reads, login failures, admin writes); /api/ops/overview (queue depth per queue, oldest pending age, worker heartbeats, serving snapshot age, backup age, nightly step states) read directly from ops.* and models.*; /api/health/{live,ready,platform}; /metrics; JSON logging with request ids.
  Owns: apps/backend/src/audit/**, ops/**, health/**. Verify: after 10 mixed requests audit rows exist with rid; ready flips to 503 when the models service is down but the Learn glossary is still served from the gateway cache; the metrics scrape works.

P2.4 Job system, Nest side (3 d)
  Deliverables: capability filter and lease on the scrape_jobs claim (queue and capabilities columns added by apps/backend/src/platform-db/sql/ops/0100_*), a reaper that REQUEUES with attempts and max-attempts instead of erroring at 45 minutes, per-VIN dedupe key for AutoHelperBot, partial unique index; apps/backend/src/scheduler/** (leader under pg_advisory_lock, DAG runner reading pipeline definitions from app_settings, enqueue into ops.job, demo-hold flag, retention jobs including discovery no-op pruning); GET /api/jobs and /api/jobs/:id over ops.v_jobs; AI-assessment startup recovery sweep for assessments left 'running'.
  Owns: apps/backend/src/workers/** (except the token handling in worker-jobs.controller.ts), scheduler/**, ai/**, apps/backend/src/platform-db/sql/ops/0100_*. Deps: P1.1.
  Verify: kill a worker mid-job on stage: the job requeues after the lease expires and completes once; two API replicas (3101 and 3102) run only one scheduler; a stuck 'running' assessment is recovered without a new paid call; the cancelled live-clone jobs stay cancelled. The leader lock is the precondition for any multi-replica Kubernetes release.

P2.5 Scraper worker capabilities (1.5 d)
  Deliverables: apps/scrapers/vinworker/** advertises capabilities (scrape.copart, scrape.iaai, scrape.myauto, scrape.autohelperbot plus office-vpn), sends workerId and capabilities, honours leases and heartbeats, scoped service token. No handler changes. Stage has no credentials: dry-run mode only.
  Owns: apps/scrapers/vinworker/**. Verify: unit tests plus a fake-claim run against :3101 proving an AutoHelperBot job is never claimed by a worker without office-vpn.

P2.6 Python app core (5 d)
  Goal: ONE FastAPI process on :8199 mounting the existing routes unchanged.
  Deliverables: apps/models/platform_models/server/{app.py, identity.py (ES256 verifier, dependency per router, role checks), legacy_mount.py (app.include_router(demandlab.api.app.router, prefix='/m/lab') plus a path alias table), cards.py (/m/models, /m/models/{id}, /m/glossary from demandlab.model_cards), ops.py (monitor and outcomes JSON from models.run and run_event, plus the legacy inline HTML at /m/ops/legacy/* REWRITTEN at serve time: API base, nav links, Demand Lab link, injected base tag), readiness.py (/livez and /readyz, store built at startup under a lock; status only, answers on the pod network), hotswap.py (pointer watcher plus NOTIFY, implemented by replacing api._latest and clearing the store cache; native in P3.1), limits.py (per-class semaphores, 429), logging.py (JSON, request id)}. Imports the demandlab library from the staged lab copy (P1.4), UNMODIFIED. VINPRICE_WARM=0. Stage never writes outside ~/platform/data (the symlink and assert from P1.4).
  Owns: apps/models/platform_models/server/{app,identity,legacy_mount,cards,ops,readiness,hotswap,limits,logging}.py. Deps: P1.3, P1.4, P1.5.
  Verify on host: precondition: the staged lab copy's 13 hashed modules equal the live mirror's sha256; all 31 legacy routes return the baseline hashes under /m/lab through the signed-assertion path (baseline as_of); an unsigned, expired or wrong-aud request gets 401; RSS after startup is RECORDED (expected about 8 GB with the unmodified library; target 4.5 GB is P3.1) together with whether torch is in sys.modules; /readyz is false until the store is loaded; a pointer flip swaps the store through the shim without restart and without a failed request in a 50 req/s probe; the rewritten ops pages load in headless chromium and every fetch URL resolves 200 through :3101 (test added to P3.11's list as well).

P2.7 Oracle fold-in router (4 d)
  Deliverables: apps/models/platform_models/server/vin/** (new code ported from vinoracle: resolve via v_vehicle_profile_v1 with "vin = $1" on a pooled read-only connection as role vin_models; verdict and listing risks; live-bid decision that carries observed_at and treats a bid older than the auction date or N hours as unknown; /m/vin/{vin} with an as_of parameter, /m/vin/{vin}/profile, /m/vin/{vin}/prices; typeahead is served by Nest's vehicle search; the deletions listed in section 8); apps/models/tests/vin/**.
  In-process resolver: the library resolves a VIN by an HTTP call to ORACLE_URL (default http://127.0.0.1:8110, the LIVE Oracle). A self call through the gateway would be rejected (no assertion) and could deadlock the threadpool. So platform_models replaces estimate.resolve in-process with a direct call to this router's profile function (a shim in platform_models, the library untouched, so fit keys do not change), applied identically in every stage worker, and VIN_ORACLE_URL is set in every stage env to a closed local port so that any leak fails loudly instead of reaching the live :8110. P3.1 makes the injection native.
  Owns: apps/models/platform_models/server/vin/**, apps/models/platform_models/compat/** (the shim), apps/models/tests/vin/**. Deps: P1.2, P2.6.
  Verify: on the 100 baseline VINs the profile fields equal Oracle's; estimate numbers equal the baseline with the same as_of; stale-bid test: a Copart bid older than the threshold yields 'unknown', never 'Walk away'; Postgres down returns a 503 state, not a 500 trace; stage makes no request to :8110 (confirmed by a connection log on the live Oracle and by the closed port).

P2.8 Compute path and workers (5 d)
  Deliverables: apps/models/platform_models/server/compute/** (cache key, estimate_cache read and write, enqueue with dedupe, LISTEN/NOTIFY wait 2.5 s, 202 contract, 'warming' state); apps/models/platform_models/worker/{estimate.py, batch.py, gpu.py, runner.py, tailer.py} (claim through ops.claim, lease heartbeat, SIGTERM drain, cores and nice settings, progress events to models.run_event, fits preloaded, tailer ingests progress.jsonl, every process started with VIN_PLATFORM_ROLE); a STAGE WARM JOB (batch queue) that loads or refits the champion set on stage when the fits are absent or the code hash differs. Because VINPRICE_WARM=0 and lookups are inline=False, a hash mismatch would otherwise leave every lookup answering 'warming' forever.
  Owns: apps/models/platform_models/server/compute/**, apps/models/platform_models/worker/**. Deps: P1.1, P2.6.
  Verify on host (one heavy job at a time, memory guard on): 8 concurrent lookups of different cars return 8 priced answers (some via 202 then resolved); 8 simultaneous identical lookups cause exactly 1 job; none returns 'cannot value'; killing an estimate worker mid-job requeues it; a restart shows 0 refits; light-route p95 under 150 ms while a market backtest runs niced on cores 8-39 is RECORDED against the unmodified library (target enforced in P4.2); the actual per-lookup time is recorded (about 6.6 s unmodified, because the auction predict makes 504 single-row sklearn calls per car; vectorised in P3.1).

P2.9 Web foundation (5 d)
  Deliverables: apps/frontend-next/** (copy of the Demand Lab frontend with its kit under src/kit; DevOps files copied byte-identical from apps/frontend; src/auth with cookie session, login page, 401 and 403 states, RequireRole, return-to; kit http.ts with credentials, CSRF header, 'auth', 'busy' and 'pending' kinds and job polling; API_BASE helpers (/api and /api/m); header with role-aware menu; hash routes with redirects; lazy ka loading; one storage wrapper and storage-key migration; html lang before paint; .vc-legacy scope tooling and token aliases; glob-based feature registry; Playwright config pinned to the host's chromium-1134 (playwright 1.47.0); builds to apps/frontend-next/dist).
  Owns: apps/frontend-next/** except src/features/**. Deps: P1.5; P2.2 for the live check (a stub server is enough to start).
  Verify on host: npm ci and vite build in the stage release; i18n:check passes; entry chunk at most 250 kB gzip for English (record actual); login, logout, a 401 mid-session returning to the same hash route; deep link reload on #/car/vin/<VIN>; Nest at :3101 serves the build; screenshots copied to the laptop.

PHASE 2 EXIT GATE (first visible milestone): at http://localhost:3101 one login, role-gated menu, and the old Lab pages working through the gateway against either upstream; the merged Python app on :8199 passes the baseline parity run; recorded figures for the unmodified library written to docs/measurements-phase2.md; old demo unchanged (baseline compare and live-untouched).

---------------------------------------------------------------------
PHASE 3. COMPLETE THE MODELS PLATFORM AND PORT EVERY SCREEN  (about 22 elapsed days, 12 parallel packages; stage only)
---------------------------------------------------------------------

P3.1 Library change set (the ONLY editor of demand-lab code, 6 d; needs the other session finished with vinprice/targets/new.py and D4)
  Goal: remove cross-product duplication and serve-time hazards in one reviewed change, followed by one planned warm of fits ON STAGE. This is the single re-key of the fits.
  Deliverables (in vin-demand-lab/backend/demandlab): DATA_DIR and read-only-mode switches through the environment (DATA_ROOT, READONLY_DATA) plus a reloadable store (replacing the Phase 2 shims for data root, resolver and hot swap); new fit key sha1(target, approach, dataset hash, rows, last t, FIT_VERSION, library versions) with a FIT_VERSION constant and sha256-verified pickle loading (the hash compared is models.model_version.sha256 of a registry-listed path, checked before unpickling, because a pickle is code; Phase 1 review) and no default to the live vin-central .env in dealers/lots.py (dsn) and dealers/export.py (default_env_file), which today fall back to ~/VIN-Intelligence-Platform-Docs/apps/backend/.env (the startup assert and VIN_CENTRAL_HOME/VINCENTRAL_ENV contain it until then); in-process resolver injection replacing the HTTP callback to Oracle (estimate.resolve); one max-bid function (champion basis headline, engine reference beside it; /api/maxbid wraps it); a single trust source (estimate.TRUST deleted, reads source_trust through the view); vectorised auction predict (504 predicts per car today); no serve-time writes (price_grid and outcomes caches become batch outputs); mtime freshness checks (outcomes._fresh, model_cards._grid_fresh, forward._stale) replaced by snapshot_set or content hash; lazy unit_full; model_cards live blocks read cards_live.json instead of importing torch or timesfm; registry terms (18 trade terms, AI-report labels); server-composed Georgian strings fixed (ფსონი to შეთავაზება in phrases.py, dealers/lots.py, estimate.py) and moved toward codes plus parameters; one SOLD constant (price > 500), landed-cost bounds, one is-a-car rule (CAR_MAKES), a rules_version constant.
  Owns: all of vin-demand-lab/backend/demandlab/** (exclusive) and vin-demand-lab/backend/tests/** (additions). Deps: P2.6, P2.7, P2.8.
  Verify on host: golden suite and 248 tests; the 100 baseline VINs equal the baseline EXCEPT an enumerated allow-list written to docs/parity-deltas.md (unit-match fix, bid age, max-bid labelling, terminology); cold fit on stage: measured time recorded (about 12 minutes on a loaded host); after the warm, 0 refits on restart; NOW the targets apply: API RSS at most 4.5 GB, torch not in sys.modules, native hot swap, single warm lookup at most 1.5 s.

P3.2 Freeze library and promotion (4 d)
  Deliverables: apps/models/platform_models/freeze/** (one freezer for the 5 warehouse views, 2-day lag, .partial then rename, sha256 manifest, verify with golden/snapshot_assertions.json; freeze_central; dealers raw derived from the frozen set); promote gates and a freshness report (snapshot age; newest Copart, IAAI, myauto import 43, 86 and 48 days today; upcoming-lot count). Uses the ClickHouse credential from P0.0 in batch workers only.
  Owns: apps/models/platform_models/freeze/**. Deps: P1.3, P2.8.
  Verify: a stage freeze takes about 17 s and writes a registry row; twice for the same cutoff gives byte-identical parquet; verify passes; a killed run leaves only a .partial directory that is ignored.

P3.3 Pipelines and nightly DAG (4 d)
  Deliverables: apps/models/platform_models/pipelines/** (step definitions: freeze, spells, panel, supply, backtest market and segment (+supplyfc), outcomes --write-policy, cards_live.json, unit forecasts, vinprice backtest and warm, dealers nightly adapter, promote, freshness gate), JSON pipeline definitions consumed by the Nest scheduler, run records into models.run and ops.pipeline_run.
  Dealers adapter: export.py reads its database settings ONLY from a parsed env FILE (VINCENTRAL_ENV or --env-file) and has no environment-variable path; it also issues DDL. The adapter therefore writes a mode-600 env file under ~/platform/env containing the DSN of the OWNING role ('vin' in stage, until P6.1) and DEALERS_SCHEMA, points VINCENTRAL_ENV at it, and runs the dealers steps as that role; export.py is not edited.
  Owns: apps/models/platform_models/pipelines/**. Deps: P2.4, P2.8, P3.2.
  Verify: a full chain on stage as one run (the first ever auditable run); a failed step stops downstream steps and raises a notification row; a step skipped by a gate is visible; three consecutive nights are required in P4.4.

P3.4 Precompute (3 d)
  Deliverables: apps/models/platform_models/precompute/** (unit_forecast outlook, duration and pressure per unit, forward market and segment, emerging and matrix, leaderboard summaries, outcomes tables) and the routes reading them (registered readers in P2.6, a two-line hook).
  Owns: apps/models/platform_models/precompute/**. Verify: /m/lab/emerging and /forward answer under 100 ms from rows; values equal baseline for the same snapshot_set.

P3.5 Dealers backend (integrator for Phase 3, 3 d)
  Deliverables: apps/backend/src/dealers/** reads the contract tables with the DEALERS_SCHEMA setting; masking by role in the service layer (staff logins admin and above only); audit rows; run_id and computed_at fields; a 'no upcoming lots' state (past-auction lot recommendations hidden by default with a toggle); contract-version check; app.module.ts and package files for Phase 3.
  Owns: apps/backend/src/dealers/**, app.module.ts, package.json and package-lock.json for Phase 3. Verify: an expert response lacks manager, sale and expert_login; admin has them; every call writes an audit row; the 1,415 past-lot rows are hidden by default; apps/backend/test/dealers.test.js (untracked today) passes in CI.

Frontend slices (each owns exactly one feature directory; shared files untouched thanks to glob registration; each includes its own i18n externalisation, ka dictionary file, tips mappings and Playwright smoke). All depend on P2.9 and the matching backend routes.
  P3.6 Car module (5 d): apps/frontend-next/src/features/{car,carmodel}/**. One VIN box and validator; Price and bid with live-bid age, room and listing risks; facts sheets; time to sell and outlook; busy, pending and warming states; redirect from #/<VIN>; Facts and sources wired to Nest (replacing the VehicleDrawer modules: attributes, history, photos, auction links, collect).
  P3.7 Market, Signals, Learn (3 d): features/{market,signals,learn}/** adopted from Lab; dead code deleted after a reachability check; #/market/listings placeholder routes to P3.10.
  P3.8 Dealers (4 d): features/dealers/** ported to kit components; role-gated; Unit page replaced by a link; terminology fixes.
  P3.9 Admin (5 d): features/admin/** (stats, users, settings, workers, discovery, layout, collect, activity, spend), under .vc-legacy at first and converted in order of use; admin-only draft-translation tracker listing the [native] lines.
  P3.10 Vehicles, AI report, myauto (5 d): features/{vehicles,ai,listings}/** (7,931-VIN list with source filters, guarantee decision report, myauto.ge listings).
  P3.11 Ops pages (2 d now, 6-8 d native later): features/ops/** with the iframe interim at #/admin/ops and #/admin/ops/outcomes plus native queue, snapshots and jobs panels from /api/ops/overview; owns the load-and-fetch test of the rewritten legacy pages.
  P3.12 Terminology and Georgian review pack (2 d): docs/ka-review/** (the [native] and newly externalised lines as a reviewable sheet; owners per feature); no code files.
  Verify for each slice on the host: i18n:check and tips:check green; Playwright smoke on :3101 (login, the slice's main flow in English and Georgian, role gating, deep-link reload); screenshots at 375, 768 and 1280 px with ?lang=long copied to the laptop for review; the same VIN gives the same bid as live :5173 and :5180 (baseline compare, same as_of).

PHASE 3 EXIT GATE: every current screen is reachable by URL on :3101; parity deltas documented and listed for the user's approval; the chain runs end to end on stage; the P3.1 targets are met.

---------------------------------------------------------------------
PHASE 4. HARDENING, SOAK, DRILLS  (about 8 elapsed days; stage only)
---------------------------------------------------------------------

  P4.1 Security suite (2 d): tests/security/** with the role matrix for every route class, CSRF, throttling, assertion replay, expiry, aud and kid rotation, no direct access to :8199 without a valid assertion, /readyz answering status only to a non-loopback caller, dealer masking, audit completeness, cookie names per environment, exposure probe on loopback and from the laptop for 3101 and 8199 and the second interface, no 0.0.0.0 listener, secrets absent from logs. Verify: all green; report saved.
  P4.2 Performance and concurrency (2 d): tools/acceptance/perf/** with single lookup warm at most 1.5 s, 8 concurrent = 8 priced answers, light-route p95 at most 150 ms while a backtest runs, API RSS at most 4.5 GB, no 429 storms, cold start recorded; compared with the baseline latency.csv.
  P4.3 Parity at scale (2 d): the 600-VIN sample captured from live at concurrency 1 off-hours with an explicit as_of, versus stage /m/vin; enumerated deltas only; match-versus-card disagreement reduced; Oracle equals Lab identity test (both endpoints call one function).
  P4.4 Soak (3 nights, unattended): the nightly DAG on stage three nights in a row; snapshot age under 2 days; ops.pipeline_run complete; a deliberate failed-step drill; demo-hold flag respected; freshness banner shown.
  P4.5 DR and rollback drills (2 d): restore a backup into the stage cluster, run the cutover script against spare ports (3201 and 8299) end to end, run the rollback script, measure the time (target under 5 minutes). Documents docs/runbooks/{cutover.md, rollback.md, restore.md, pg-hardening.md}.
  P4.6 Cutover tooling (2 d): tools/cutover/** (state-file driven and idempotent: preflight checks including the live-untouched check, globals dump, final backup, cancel the three pending live scrape_jobs, stop old, additive migrations on live, adopt or refresh the registry on the live data root, copy the stage-built fit set, start new, smoke, redirector, tunnels), tools/redirector/** (about 20-line HTML and JS server for 5173, 5180, 5190, 8600 mapping old hashes), tools/cutover/rollback.sh; a monorepo CI step that builds apps/frontend-next.
  P4.7 Docs rewrite (3 d): docs/architecture/PLATFORM.md (auth, route count, schemas), deploy/DEPLOY.md, deploy/k8s/README (old manifests marked "reference only"), deploy/INFRA_RESOURCE_REQUEST.md amendments, RUNBOOK.md; the DevOps request refreshed with measured resources.
  Owners are disjoint directories as named. PHASE 4 EXIT GATE = go or no-go package for the user.

---------------------------------------------------------------------
PHASE 5. CUTOVER  (half a day; ONLY with the user's explicit approval and a chosen window, D10)
---------------------------------------------------------------------

  P5.0 (day before; additive and reversible): final backup and restore test; globals dump; create roles, schemas and views on the LIVE vin_central by the same migrations (no behaviour change for the old stack); cancel the three pending live scrape_jobs (copart, iaai, myauto), otherwise the first worker start fires three scrapes against live sites.
  P5.1 Window (about 30 minutes): announce; final pg_dump; pause the scheduler on the old API; stop live 3001, 5190, 5173, 5180, 8099, 8110, 8600; flip ~/platform/current to the release; stop stage processes to free memory; copy the stage-built fit set and adopt snapshot_set #N into the live data root and re-adopt; start the new Nest on :3001 and the Python app on :8099 (loopback) against the LIVE DB and data; start workers (estimate and batch; scrapers OFF); start the redirectors on 5173, 5180, 5190, 8600 and the loopback fallback monitor; enable the scheduler on the new API (only one); run the smoke and parity harness on real ports; run the exposure probe.
  P5.2 Rollback (under 5 minutes, rehearsed): stop new programs and redirectors; start the old services from the untouched live trees with the unchanged start_all.sh; restore the old scheduler flag. The DB needs no rollback because everything was additive (the new roles stay until removed by the note in section 5). Keep the old stack's directories and the pre-cutover backups for 14 days.
  Verify: smoke through the tunnel (login, VIN to bid, Georgian toggle, Dealers hidden for a non-permitted role, deep-link redirects from the old URLs), parity compare, and a zero 5xx error budget for the first hour.

---------------------------------------------------------------------
PHASE 6. AFTER CUTOVER  (about 15 days; starts after 14 clean days or earlier per item)
---------------------------------------------------------------------

  P6.1 Retire the old and finish the data model: stop the old services; REVOKE old role grants; the constraint work deferred from P1.2 (foreign keys NOT VALID then VALIDATE after the orphan rows are resolved; unique (vin, lot_number) on Copart and (vin, stock_number) on IAAI created with CREATE UNIQUE INDEX CONCURRENTLY after the duplicate report is cleared; typed columns sale_at, current_bid_usd, odometer_km with a backfill job); ALTER TABLE ... SET SCHEMA dealers with compat views, dropped after a week, and table ownership moved to vin_batch (the dealers exporter then runs as vin_batch); rotate role passwords and retire 'vin' and the committed default DSN; apply the rehearsed pg_hba hardening and move the socket directory; enable WAL archiving (needs one restart); remove the temporary redirectors after the agreed period. Phase 1 review additions to this step: (a) the live pg_hba already requires scram-sha-256 on TCP and trusts only the unix socket, and the live role 'vin' has a 3-character password that the committed Oracle default DSN also knows, so rotating 'vin' is the FIRST action of this step and does not depend on the hba or socket work (docs/runbooks/pg-hardening.md); (b) drop vin_core's membership in 'vin' in the same change as the table ownership move; (c) give ops.audit_log an owner other than vin_core, so the API role cannot drop its own audit triggers; (d) a change to a column that a view reads (public.v_lots, v_open_lots, v_vehicle_profile_v1, ops.v_jobs) drops, recreates and re-grants those views in the same transaction; (e) revoke CONNECT on the database from PUBLIC after listing every login role of the cluster (TEMPORARY is already revoked by deploy/db/bootstrap/schemas.sql).
  P6.2 Repository consolidation: import vin-demand-lab backend into apps/models/demandlab and the retained Oracle logic with history (after the user commits all work branches); swap apps/frontend-next into apps/frontend (DevOps files checksum-verified); extend tools/split-repos.sh to four projects with a dry-run that must show zero diff in DevOps-owned files; delete retired code (Oracle backend and frontend, Lab dead features, central styles.css, strings, labels, glossary).
  P6.3 DevOps handoff: send the amended request and generated values files; first deploy of the models image to cai-test; add a CI include for build, tests, golden, boot-and-health smoke; confirm scheduler, replica and probe defaults; DBA runs the role bootstrap.
  P6.4 Scrapers back on, one source at a time, with watched first runs (D8); AutoHelperBot only where VPN exists; the freshness banner clears as data refreshes.
  P6.5 Native Ops dashboards in the kit (6-8 d), then retire the iframe and the fallback monitor; optionally collapse scrape_jobs into ops.job; move AI assessments and gathering fully to durable jobs; atomic spend reservation; viewer role if approved.
  P6.6 Georgian native review of the [native] sheet; remove the draft-translation flag as items close.
  P6.7 Retention: delete checkpoints/unit-min1 after a verified backup; apply the retention policy; archive or delete nn_* if the neural tier is not champion.

Totals: Phase 0 about 10 engineer-days (6 elapsed); Phase 1 about 14 (8); Phase 2 about 35 (15); Phase 3 about 52 (22); Phase 4 about 16 (8, plus soak nights in parallel); Phase 5 about 2; Phase 6 about 15. About 140 engineer-days in all. Elapsed to a cutover-ready state: about 60 working days, that is 12 to 13 weeks with 5 to 6 parallel workers.

=====================================================================
10. SAFETY RULES AND ROLLBACK
=====================================================================

Rules (hard)

  1. NEVER rsync, edit or restart into the live host mirrors (~/VIN-Intelligence-Platform-Docs, ~/vin-demand-lab, ~/vin-oracle) after Phase 0. The live Vite servers hot-reload from the same tree tools/sync-server.sh writes into, and any change to a module hashed into the fit key re-keys the live fits. All new code goes to ~/platform/releases/<label>/ through tools/sync-stage.sh, which refuses live paths; sync-server.sh itself refuses without ALLOW_LIVE_SYNC=1 (P0.3). The only live-tree writes in the project are the named files of P0.2, P0.3 and P0.8 (backed up first) and the cutover.
  2. Live ports 3001, 5190, 5173, 5180, 8099, 8110, 8600 and database vin_central on cluster :5432 are frozen. Stage uses 3101, 3102, 8199, 3201, 8299, the stage cluster :5434 (database vin_central_stage) and the scratch cluster :5433. tools/stage scripts check ss first and refuse to bind a live port unless CUTOVER=1.
  3. Stage never writes into the live data tree. It has its own copy (derived, vincentral, reference, snapshots, fits; no checkpoints, no dealers raw), the staged lab copy's data directory is a symlink to it, and a startup assert refuses any other resolution. tools/stage/live-untouched.sh runs at every gate.
  4. Fit-key rule: any edit to a module hashed into the fit key (price, scoring, targets, modelnames, estimate and others) re-keys every fit and forces a cold refit (about 12 minutes on a loaded host). Library edits happen ONLY in P3.1, on stage, followed by one planned warm. The staged lab copy before P3.1 is taken from the host's live mirror, not from the laptop, with the per-file sha256 of the hashed modules recorded and compared. The live demo's fits and code are not touched until cutover, when the stage-built fit set is copied over.
  5. Stage cannot spend money or act on the outside world: APIAUCTIONS, CARFAX and ANTHROPIC keys are blank, scraper credentials are absent, the scheduler is off, all workerSchedules are disabled, the cloned DB has its pending scrape_jobs cancelled. The live DB's three pending jobs are cancelled in P5.0.
  6. Backup before every DB-touching step, verified by restore-test.sh, and a rollback note per work package. No Postgres restart before the cutover window. DDL is additive and idempotent until P6.1. pg_hba, role-password and socket changes are rehearsed on the scratch cluster first and executed only in P6.1 (rotating 'vin' earlier would break the live Oracle, which uses a committed default DSN). Cluster-global roles are created on the live cluster only at P5.0, after a globals dump.
  7. Resource budget: stage processes run nice 10; batch and gpu are taskset to cores 8-39; the API and estimate workers to 0-7. The memory guard stops stage processes (batch and gpu first) when MemAvailable falls under 12 GB; the host watchdog's 4 GB threshold is the last line, not the plan. In Phase 2 only one of {estimate x2, batch, gpu} heavy jobs runs at a time. Backtests, freezes and baseline capture run off-hours at concurrency 1 against live endpoints. The demo-hold flag pauses the nightly DAG during presentations.
  8. VPN drops: every long step is detached with pid and exit files and is resumable (.partial then atomic rename; idempotent migrations; a cutover state file). If ssh fails, wait in a loop. Nothing executes on the laptop: no python, node, npm, tsc, tests or builds.
  9. Secrets: .env* and .pw-profile* are excluded from every sync; env files are mode 600 on the host; values are never printed (key names only); .env files are never sourced in bash. The Oracle default DSN and the seed-dev-users password are removed from code before any new service ships. The exposed key fragment is rotated.
  10. Exposure: Phase 0 closes and measures it before any stage service starts. New services bind 127.0.0.1 only. The probe is repeated at every phase gate and at cutover, including the second interface 16.1.15.2/30 from the host side. Because the firewall rules cannot be read without root, loopback binding, not the firewall, is the control.
  11. Auth: unauthenticated apps stay loopback-only until cutover; from cutover every Nest and Python route needs a session or a signed assertion. Edge-guard (P0.5) exists as a switch, off by default (D5).
  12. PII: dealer data stays under dealers/<id> mode 0700 on the host, is never copied to the laptop or into demo and static exports (a test fails the build if dealers appear in baked data), is masked in Nest for non-admin roles, and every read is audited. Backups of PII stay on the host unless D3 says otherwise.
  13. Parallel work: one owner per directory per phase; named integrators for shared files; frontend slices self-register; workers never commit, revert, reset or stash. Migration number ranges are reserved.
  14. DevOps-owned files (Dockerfile, nginx.conf, docker-entrypoint.d, .gitlab-ci.yml in all apps) are copied byte-identical and guarded by deploy/devops-owned.sha256 in CI. Changes DevOps needs are sent as requests, never pushed. The old deploy/k8s manifests are marked "reference only".
  15. (Amended by the owner 2026-11-02.) Language-model chat exists only as the role-aware assistant (Nest src/assistant, the chat app apps/assistant-web at /chat/): Claude behind a swappable adapter, tools that call the platform AS the user, per-role tools and knowledge, daily caps, every paid fetch confirmed by the person in the chat. Paid sources may run on stage once the owner has put their keys there. The old language-model routes /api/narrate and /api/analyst/break stay unmounted; docker-compose.local-ai.yml and Dockerfile.ai are dropped. No training on the laptop; GPU jobs run only on the host, one at a time, under the watchdog.
  16. Cutover needs the user's explicit approval and a chosen window (D10), a green Phase 4 gate, a fresh verified backup, a rehearsed rollback under 5 minutes and the pending scrape jobs cancelled. The old stack's directories, database state and redirect ability are kept for 14 days. Only one scheduler is enabled at any time.
  17. Parity is a hard gate: the baseline from P0.7 (golden Camry; 100 then 600 VINs; the 31 Lab routes, all with an explicit as_of) must be reproduced. The only permitted differences are enumerated in docs/parity-deltas.md and approved by the user: unit-match fix, bid-age guard, max-bid labelling, terminology strings.

Rollback summary (every package writes ~/platform/rollback/<WP>.md)

  P0.2 / P0.3 / P0.8   restore the .orig scripts and the previous dist, restart (about 2 minutes). Dev users: set is_active back to true.
  P0.4 to P4.x         stop stage (tools/stage/down.sh); nothing live was touched; drop the stage cluster directory if needed.
  P5.0                 views, roles and schemas are additive; REASSIGN OWNED, DROP OWNED, DROP ROLE for the four roles; the old stack ignores them.
  P5.1                 tools/cutover/rollback.sh (under 5 minutes, rehearsed in P4.5).
  P6.x                 each item has its own note; constraint creation uses NOT VALID or CONCURRENTLY forms that can be dropped; the compat views remain for the rollback window; no old-stack data is deleted before the 14-day retention ends.

=====================================================================
11. SECURITY FINDINGS FIXED BY PHASE 0 (and what remains for later phases)
=====================================================================

  Finding (measured in the audits and the feasibility review)         Fixed by            State after
  ------------------------------------------------------------------  ------------------  ------------------------------------------------
  Monitor :8600 listens on 0.0.0.0 with no auth                       P0.2                loopback only; probe saved
  Nest API :3001 listens on all interfaces                            P0.2                loopback only (HOST env, default unchanged for k8s)
  Committed-password superadmin path (three @local.test users)        P0.3 and D2         deactivated, seed refuses outside local
  Fail-open JWT_SECRET default                                        P0.3                services refuse to boot without a real secret
  Shared worker token compared non-constant-time                      P0.3                timing-safe compare; scoped tokens in P2.2
  .env files readable, copied by sync-server.sh                       P0.3                600 on host; sync excludes secrets
  Key fragment printed in an audit transcript                         P0.3 (list)         rotation list flagged to the user
  No backups, one device                                              P0.1 and D3         nightly dump, weekly data copy, monthly restore test
  Live sync can change the demo and re-key fits                       P0.3 and P0.4       sync-server.sh refuses by default; stage sync refuses live paths
  New python programs could be paused or killed by the watchdog      P0.8                role marker allow-list
  Unauthenticated live UIs and APIs                                   P0.5 (switch), D5   loopback plus tunnel remains the control; real login at cutover
  Stage could write the live data tree (editable install, no override) P1.4                symlinked data root, startup assert, live-untouched gate
  Superuser-like single DB role 'vin' and trust auth                  P1.1, P1.7, P6.1    four roles on stage now; live hardening after cutover (security rating is conditional on P6.1)
  Browser-held Bearer token, no CSRF                                  P2.2                HttpOnly cookie plus CSRF header; Bearer kept
  Unthrottled login                                                   P2.2                5 per minute with lockout
  No audit trail for VIN and dealer reads                             P2.3, P3.5          audit_log with request ids
  Dealer staff logins visible to every role                           P3.5 and D7         masked below admin

  Not fixed until after cutover: the live cluster's pg_hba trust settings, the shared role 'vin' and its committed DSN (P6.1); WAL archiving (P6.1); credentials baked into images by Vault (a DevOps matter, section 7).

=====================================================================
12. RISKS
=====================================================================

  R1 Fit re-key (high impact, medium probability). Any library edit outside P3.1, or a staged lab copy that differs from the host mirror, forces a 12-minute cold refit and makes every lookup answer 'warming'. Mitigations: the staged copy comes from the host mirror with hash equality as a precondition; the stage warm job; one planned re-key in P3.1.
  R2 The other session finishing vinprice/targets/new.py is a gate for P3.1. Mitigation: the mount-as-is design makes Phases 1 and 2 independent of it; P3.1 starts only when it is finished and its changes are committed.
  R3 Memory. The unmodified library takes about 8 GB per API process, plus two estimate workers, a batch worker, and Postgres, on a host whose watchdog kills at 4 GB free. Mitigations: memory guard at 12 GB, one heavy job at a time in Phase 2, cgroup caps only if tested, real targets enforced after P3.1.
  R4 VPN drops during long steps. Mitigation: detached, resumable steps and wait loops.
  R5 Parity drift over a 12-week project because the pricing clock moves daily. Mitigation: explicit as_of everywhere; as_of parameter on /m/vin from the start; enumerated deltas.
  R6 Live-demo disturbance during Phase 0 (two restarts, baseline capture touching caches). Mitigation: off-hours, backups first, announced window, data-tree diff recorded.
  R7 Georgian terminology and the 1,054 [native] drafts are unreviewed. Mitigation: binding terms before the port, visible draft marker, review as a gate for a production release, not for the cutover (D11).
  R8 Stale and unvalidated data: Copart, IAAI and myauto imports are 43, 86 and 48 days old; the auction target has no champion (92 truth rows, 0 splits). Dealer recommendations then point at finished auctions. Mitigation: freshness banner, hidden past lots, 'not validated' flag (D13).
  R9 Iframe ops pages depend on a serve-time rewrite of hard-coded URLs. Mitigation: rewrite plus a fetch-resolution test; fallback monitor on loopback.
  R10 Kubernetes handoff gaps: fixed 8080 port, Vault-at-build secrets, scheduler default on, no object store for the data root. Mitigations: documented requests (D8, D20), leader lock before any multi-replica release.
  R11 Scale of the workload (about 140 engineer-days; WP3.1 is a serial, single-person gate). Mitigation: decide worker count after Phase 1 (D16); name the critical path.
  R12 Browser test tooling on the host (no sudo for browser libraries). Mitigation: pin Playwright to the installed chromium; screenshots reviewed on the laptop.
  R13 Cookie scoping by host not port on localhost. Mitigation: distinct cookie names and secrets per environment.
  R14 Single point of failure: one host, one disk, no PITR until P6.1. Mitigation: backups from day one; D3.

=====================================================================
13. DECISIONS THE USER MUST MAKE (with recommendations)
=====================================================================

  D1  Approve the live-touching restarts of Phase 0 (Nest API rebuilt and bound to 127.0.0.1; monitor restarted on loopback; watchdog script replaced and restarted) and choose the maintenance minute. Recommendation: yes, one announced 2-minute window; all are backed up and reversible. Training and GPU jobs are not affected.
  D2  Dev and demo accounts on the host DB: the three @local.test users share a committed password. Recommendation: deactivate (not delete) them after you confirm nobody depends on dev.admin (last login 2026-10-20 per the audit); keep your real superadmin; give admin@demo.com and expert@demo.com new passwords known only to presenters.
  D3  Where the second backup copy goes. Recommendation: a second path on the host now; a weekly pull of the pg_dump only (it contains emails and password hashes, so encrypt it) to the laptop or, later, a bucket. Dealer PII data stays on the host.
  D4  The headline max-bid basis (economics owner sign-off). The engine chain gives about $1,401 and the vinprice champion about $1,628 for the sample Camry (+16%); the blend's advantage is not clear of chance. Recommendation: keep the vinprice champion as the headline (what both live Car pages show, so demo numbers do not move), show the price-engine figure beside it as a labelled reference, expose both through one function.
  D5  Whether to put HTTP-auth edge-guard in front of the live unauthenticated UIs before cutover. Recommendation: no; loopback plus the tunnel is the control. Enable only if the host is shown to be reachable beyond the tunnel (the second interface and the LAN were not probed).
  D6  Cookie session in addition to Bearer. Recommendation: yes (HttpOnly SameSite=Lax cookie plus CSRF header; Bearer kept), with distinct cookie names per environment.
  D7  Dealer PII visibility and a read-only 'viewer' role. Recommendation: experts see dealer names but not staff logins; admin and superadmin see logins; every read audited; no dealer data in demo exports; defer 'viewer' to Phase 6.
  D8  DevOps engagement. Recommendation: send the draft request after Phase 1 so their lead time overlaps the build (fourth project, ClusterIP models release, worker releases including a GPU pool, a shared volume for the data root, ClickHouse egress, PITR, DB sizing, DBA-run role bootstrap, removal of the RabbitMQ, Drive and pgvector asks, questions on the chart's replica, scheduler and probe defaults); never push into their files. Scrapers restart after cutover, one source at a time with watched runs, myauto last (Cloudflare), AutoHelperBot only on the office-VPN machine.
  D9  Git handling. The three repositories have large dirty trees (86 and 18 uncommitted paths; untracked vinprice, dealers, forward, outcomes, model_cards, monitor, tests). Workers never commit. Recommendation: your own session commits the groups in docs/migration/commit-plan.md on work branches before Phase 2; consolidate the repositories (with history) only after cutover (P6.2).
  D10 Cutover date, window and rollback retention. Recommendation: off-hours, announced; rollback possible for 14 days; old ports kept as redirectors for 2 to 4 weeks; not scheduled until the Phase 4 package is reviewed.
  D11 Georgian. Approve docs/ka-terms-binding.md now (შეთავაზება not ფსონი; მეთოდი versus მოდელი; one word for car; one verdict per page). Recommendation: ship at cutover with a visible 'draft translation' marker; make native review a gate for a production (non-demo) release.
  D12 Ops dashboards. Recommendation: accept the iframe at cutover and require the native port within two weeks after; keep the loopback fallback monitor until then.
  D13 Presentation of unvalidated or stale data. Recommendation: show 'not validated' on any deal that rests on the auction target, hide past-auction lots by default, show data dates on every number.
  D14 Retention and deletion. Recommendation: after a verified backup delete checkpoints/unit-min1 (1.2 GB); keep nn_* until the neural tier is formally retired; apply the snapshot, derived and fit retention in section 5; archive progress.jsonl.
  D15 Ask the warehouse owner why PII_API_Dastafe_WH returns the same data as API_Dastafe_WH for our account and which one is the intended source; until answered treat both as PII.
  D16 Resourcing. The plan assumes 5 to 6 parallel workers on disjoint directories (12 to 13 weeks). With 3 workers expect 15 to 18 weeks. Recommendation: start Phase 0 now and decide the worker count after the Phase 1 gate. The most schedule-sensitive item is P3.1, which also waits for the other session's vinprice/targets/new.py work.
  D17 (new) Secret provisioning (P0.0). The new services need env files with database role passwords, signing keys, service tokens and the read-only ClickHouse credential. Recommendation: you create them (or approve a specific cp of the ClickHouse file that nobody reads); random secrets are generated with openssl rand into 600 files; stage keys for paid APIs stay blank.
  D18 (new) Stage on its own Postgres cluster (:5434), instead of a second database on the live cluster. Recommendation: yes. It costs a few hundred MB, keeps cluster-global roles off the live cluster until P5.0, and makes role isolation tests real because stage uses scram and a non-trust hba. This replaces the reviewed plan's same-cluster design.
  D19 (new) Freeze of the live code folders on the host for the duration. tools/sync-server.sh would now refuse to write into the live mirrors without ALLOW_LIVE_SYNC=1, because a sync hot-reloads the live Vite servers and any change to a hashed library module re-keys the live fits. Recommendation: yes, and tell the other session; live demo fixes then use the override knowingly.
  D21 (DECIDED by the user, 2026-10-21) Branding: the one frontend follows VIN Central's brand ("Deep Field": name, mark, indigo, status colours, fonts, nav, light and dark). Demand Lab supplies structure only. See section 6, Design system merge.
  D20 (new) Data root in Kubernetes. The library needs a POSIX path. Recommendation: ask DevOps for a ReadWriteMany shared volume instead of an S3 bucket; build a storage abstraction only if they cannot provide one.

=====================================================================
14. LAUNCH TABLE OF WORK PACKAGES
=====================================================================

Waves are launched in order; packages in a wave run in parallel. "Owns" is the exclusive path set. Dependency "gate" = the phase exit gate before it.

  Wave 0a (user)       P0.0 secrets                      owns ~/platform/env/**                                  deps none
  Wave 0b              P0.7 baseline                     owns tools/baseline/**, ~/platform/baseline/**          deps none (off-hours)
  Wave 0c              P0.1 backups                      owns tools/backup/**, tools/cron-install.sh, ~/backups/**, cron.d/10-backup.cron   deps P0.0
                       P0.6 repo hygiene                 owns vin-demand-lab/.gitignore, docs/migration/**, deploy/devops-owned.sha256       deps none
                       P1.5 contracts                    owns docs/contracts/**, deploy/CONFIG.md, docs/ka-terms-binding.md                deps none
  Wave 0d              P0.8 watchdog                     owns host ~/watchdog.sh, tools/server-watchdog.sh       deps P0.1
                       P0.3 hygiene                      owns tools/hygiene/**, seed-dev-users.js, auth.module.ts, jwt.strategy.ts, worker-jobs.controller.ts, tools/sync-server.sh   deps P0.1, P0.7
                       P0.4 staging scaffold             owns tools/sync-stage.sh, ci-host.sh, tools/stage/**, tools/stage-tunnel.sh, ~/platform/** (not baseline, backups, cron.d, env)   deps P0.1, P0.0
                       P0.5 edge-guard                   owns tools/edge-guard/**                                deps none
  Wave 0e              P0.2 exposure and bind (integrator P0)   owns main.ts, tools/probe-exposure.sh, host ~/start_monitor.sh   deps P0.1, P0.7, P0.3
  Gate 0
  Wave 1               P1.1 database spine               owns deploy/db/bootstrap/**, apps/backend/src/platform-db/** (not sql/public), nest-cli.json   deps P0.4
                       P1.4 venv, staged lab copy, tests owns apps/models/requirements.lock, tests/legacy_runner/**, tools/ci/models.sh, releases/*/lab    deps P0.4
                       P1.6 DevOps draft                 owns deploy/services.yaml, deploy/DEVOPS-PLATFORM.md, tools/gen-*.py   deps P1.5
                       P1.7 hardening rehearsal          owns tools/pg-rehearsal/**, docs/runbooks/pg-hardening.md   deps P0.1
  Wave 1b              P1.2 core-data contract           owns platform-db/sql/public/**, docs/data-dictionary.md, docs/data-quality-report.md   deps P1.1
                       P1.3 registry                     owns apps/models/platform_models/registry/**, apps/models/pyproject.toml   deps P1.1, P1.4
  Gate 1
  Wave 2a              P2.2 session and platform (integrator P2)  owns apps/backend/src/auth/**, main.ts, app.module.ts, common/**, workers/worker-jobs.controller.ts, package.json, package-lock.json   deps P1.1, P1.5
  Wave 2b (parallel)   P2.1 gateway                      owns apps/backend/src/gateway/**, scripts/gen-access.ts   deps P1.5 (verify after P2.2)
                       P2.3 audit, ops, health           owns apps/backend/src/{audit,ops,health}/**   deps P1.1
                       P2.4 jobs, scheduler, AI sweep    owns apps/backend/src/{workers (except token file),scheduler,ai}/**, sql/ops/0100_*   deps P1.1
                       P2.5 scraper capabilities         owns apps/scrapers/vinworker/**   deps none
                       P2.6 Python app core              owns apps/models/platform_models/server/{app,identity,legacy_mount,cards,ops,readiness,hotswap,limits,logging}.py   deps P1.3, P1.4, P1.5
                       P2.9 web foundation               owns apps/frontend-next/** except src/features/**   deps P1.5 (live check after P2.2)
  Wave 2c              P2.7 Oracle fold-in               owns apps/models/platform_models/server/vin/**, platform_models/compat/**, tests/vin/**   deps P1.2, P2.6
                       P2.8 compute path and workers     owns apps/models/platform_models/server/compute/**, platform_models/worker/**   deps P1.1, P2.6
  Gate 2 (first visible milestone, section 9)
  Wave 3a              P3.1 library change set           owns vin-demand-lab/backend/demandlab/** (exclusive), backend/tests/**   deps P2.6, P2.7, P2.8, the other session finished, D4
  Wave 3b (parallel)   P3.2 freeze and promotion         owns apps/models/platform_models/freeze/**   deps P1.3, P2.8
                       P3.5 dealers backend (integrator P3)  owns apps/backend/src/dealers/**, app.module.ts, package files   deps P2.2
                       P3.6 car; P3.7 market, signals, learn; P3.8 dealers UI; P3.9 admin; P3.10 vehicles, AI, myauto; P3.11 ops pages   each owns its own features/<name>/** only   deps P2.9 and matching routes
                       P3.12 Georgian review pack        owns docs/ka-review/**   deps P1.5
  Wave 3c              P3.3 pipelines                    owns apps/models/platform_models/pipelines/**   deps P2.4, P2.8, P3.2
                       P3.4 precompute                   owns apps/models/platform_models/precompute/**   deps P3.1, P2.8
  Gate 3
  Wave 4               P4.1 security; P4.2 performance; P4.3 parity at scale; P4.5 DR drills; P4.6 cutover tooling; P4.7 docs   disjoint directories (tests/security/**, tools/acceptance/perf/**, tools/acceptance/parity/**, docs/runbooks/** and tools/cutover/**, tools/redirector/**, docs/architecture and deploy/**)   deps Gate 3
                       P4.4 soak                         unattended three nights   deps P3.3
  Gate 4 (go or no-go package for the user)
  Wave 5               P5.0, P5.1, P5.2 cutover          only with the user's approval (D10)
  Wave 6               P6.1 to P6.7                      per section 9

Critical path: P0.1 -> P0.4 -> P1.1 / P1.3 / P1.4 -> P2.6 / P2.8 -> P3.1 -> P3.2 -> P3.3 -> P4.4 -> cutover.

=====================================================================
15. DISPOSITION OF THE FEASIBILITY REVIEW
=====================================================================

The review's facts were spot-checked against the laptop sources before applying (config.py computes DATA_DIR from the file path with no override; estimate.py reads VIN_ORACLE_URL with a default of http://127.0.0.1:8110; the monitor page calls fetch('/api/overview') and links to /outcomes and :5173; export.py issues CREATE TABLE IF NOT EXISTS and ALTER TABLE and reads settings from an env file; estimate._as_of uses the current time when as_of is empty; the backend Dockerfile builds from apps/backend only and nest-cli.json has no assets rule; the worker token is a single shared value). Facts that exist only on the host (editable install, table ownership, watchdog logic, memory figures) are taken from the review and re-measured by the first work packages that depend on them.

Applied

  1  Editable install and live data              Applied in P1.4 (editable line removed, staged lab copy by path, symlinked data root, startup assert, live-untouched gate). The proposal to add the missing switches to the front of Phase 2 was REJECTED (see below); they land in P3.1.
  2  Phase 2 gates depended on Phase 3            Applied: Phase 2 figures are recorded for the unmodified library; the 4.5 GB, no-torch, native hot swap and 1.5 s targets move to P3.1 and P4.2; Phase 2 uses shims in platform_models.
  3  Stage lab source could re-key fits           Applied: staged lab copy from the host mirror, 13-module sha256 precondition, explicit stage warm job in P2.8, sync-server.sh refuses by default (D19).
  4  P1.2 not additive, invalid NOT VALID UNIQUE  Applied: P1.2 is pure additive (views, source_trust, concurrent indexes, reports); FKs, unique indexes and typed columns deferred to P6.1; IAAI key corrected to stock_number; VIN normalisation dropped (0 of 7,931 differ).
  5  Dealers exporter DDL and file-only DSN       Applied: dealers step runs as the owning role 'vin' until P6.1 through a mode-600 env file; ownership not transferred early; Python's no-DDL rule has this one named exception.
  6  Legacy HTML in an iframe                      Applied: serve-time rewrite in platform_models with a fetch-resolution test; Nest serves /api/ops/overview; loopback fallback monitor kept until the native port.
  7  Ownership overlaps                            Applied: P2.2 first and sole owner of auth files, worker token file, main.ts, app.module.ts and the package files for Phase 2; P0.3's files are a baseline; P0.3 before P0.2 in one rebuild; stage tunnel is a new script so the live tunnel is not restarted.
  8  Watchdog and new python workers              Applied as new P0.8 with a VIN_PLATFORM_ROLE marker.
  9  Parity baseline not reproducible             Applied: explicit as_of everywhere, as_of on /m/vin, Oracle compared through /api/vinprice, P0.7 renamed read-mostly with pre-warm and data-tree diff.
  10 Self call for VIN resolve                    Applied: in-process resolver shim from the start (P2.7), VIN_ORACLE_URL set to a closed port in every stage env; native in P3.1.
  11 Secrets provisioning                         Applied as P0.0 and D17; base64 PEM; key NAMES only; private key only in the Nest image.
  12 Backend image and repo split                 Applied: SQL under apps/backend/src/platform-db/sql with a nest-cli assets rule, bootstrap SQL under deploy/db/bootstrap, access.generated.ts committed in the frontend with a drift check.
  13 EdDSA not supported by Nest's JWT stack      Applied: ES256 chosen once in P1.5, pyjwt and cryptography added to the lock deliberately, no HS256 fallback.
  14 Kubernetes mapping gaps                      Applied: readiness reachable on the pod network and status-only; S3 DATA_URI dropped in favour of a POSIX data root and a shared-volume request (D20); rotation means rebuilding images; frontend-next build check in CI; leader lock before multi-replica release; role bootstrap is DBA-run.
  15 Resource budget                              Applied: memory guard (12 GB) in P0.4, tested cgroup option, one heavy job at a time in Phase 2, RSS caps via ulimit not used.
  16 Schedule contradictions                      Applied: 12 to 13 weeks, about 140 engineer-days, critical path named.
  17 Cookie and CSRF on localhost                 Applied: distinct cookie names and secrets per environment, __Host- over HTTPS, header-only CSRF accepted explicitly.
  18 Playwright on the host                       Applied: pinned to the installed chromium, screenshots copied to the laptop.
  19 Cluster-global roles on the live cluster     Applied in a STRONGER form than the review proposed: stage gets its own Postgres cluster (D18), so no role is created on the live cluster until P5.0, after a globals dump with a DROP ROLE rollback note; the review's lighter fix (document it and dump globals first) is still included for P5.0. The statement that role isolation tests prove only grants is addressed because stage uses scram and a non-trust hba; the live cluster's security rating remains conditional on P6.1.

Rejected or adjusted, with reasons

  - Part of 1 and 2 (move the data-root, read-only, S3, hot-swap switches and the serve-time-hazard edits to the front of Phase 2 as an early demand-lab edit): REJECTED. Any edit to a hashed library module re-keys every fit; doing it before the parity baseline is established would force a refit twice (once early, once in P3.1) and would remove the unmodified-library parity oracle. The symlinked data root, startup assert and platform_models shims achieve the safety goals without touching the library.
  - Part of 14 (an object-store DATA_URI with the same keys): dropped rather than fixed, because the library and the atomic-rename protocol are POSIX-only; replaced by the shared-volume request.
  - Part of 15 (per-process RSS caps): replaced by the memory guard because ulimit -v breaks torch and Arrow; cgroup caps are used only if the P0.4 test shows they work with Linger=no.
  - Part of 3 (ask the other session to stop running sync-server.sh): implemented as a guard with an explicit override rather than a request alone, so the demo cannot be changed by accident.
  - Verified-ok items (egress to npm and PyPI, usable user crontab, memory headroom, VIN case, FK ordering safety, existing JwtAuthGuard and LeaderService, DEALERS_SCHEMA support, mountable api.py router, nginx and tunnel behaviour, watchdog exclusions for live apps) required no change and are relied on as stated.

End of document.
