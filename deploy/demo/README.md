# The VIN Central demo instance (frozen demo on the GPU host)

One web app behind one login, served by one Nest API that fronts one internal Python API, running on the GPU host
`10.36.0.14`. It is a **frozen copy**: its own release, its own database copy, its own secrets. It does not change when
stage changes, and nothing it does reaches the live system.

```
 browser ──HTTPS or HTTP──> [your proxy, optional] ──> 10.36.0.14:8080  demo-nest (Nest: web app + /api + gateway /api/m/**)
                                                              │ ES256-signed identity header, loopback only
                                                              v
                                                       127.0.0.1:8189  demo-models (Python app)   + estimate, batch, tailer workers
                                                              │
                                                       127.0.0.1:5434  database vin_central_demo  (a copy of live vin_central)
```

Only the demo port (default **8080**) is ever opened to the network. The Python app, the workers, both Postgres clusters and
every other port stay on 127.0.0.1. The live demo (ports 3001, 5190, 5173, 5180, 8099, 8110, 8600 and Postgres 5432) is not
touched.

## For the network team

To give people access we need one of these two arrangements. Tell us which one you choose.

**A. Your proxy does TLS (recommended)**

1. DNS: an **A record** for the name you choose (for example `vin.caucasusauto.com`) pointing to **10.36.0.14**.
   Point it at your proxy instead if the proxy has its own address.
2. Proxy: forward `https://<name>/` to `http://10.36.0.14:8080/`. Pass the `Host` header and **set `X-Forwarded-For`**
   (and `X-Forwarded-Proto: https`). WebSockets are not needed. Allow request bodies of at least 1 MB.
3. Firewall: allow TCP **8080** to 10.36.0.14 **from the proxy only**.
4. Send us the proxy's IP address(es). We start the demo with
   `--trust-proxy <those addresses> --cookie-secure --origin https://<name>`.
   The login throttle and the audit log then see the real client address, not the proxy's.

**B. We do TLS on the host**

1. DNS: an **A record** for the name pointing to **10.36.0.14**.
2. Give us the certificate (full chain, PEM) and its private key (PEM) for that name. We copy them onto the host into
   a mode-600 folder. Never send the key by e-mail or chat: put it on the host yourself, or hand it over in person.
3. Firewall: allow TCP **8080** (or the port you want, for example 443 through a port forward) to 10.36.0.14 from the
   networks that should see the demo.
4. We start the demo with `--tls-cert FILE --tls-key FILE` (the session cookie then gets `Secure` on its own).

With either option, people open `https://<name>/` and sign in with their normal VIN Central account.

Plain HTTP inside the VPN, with no name and no TLS, also works (`http://10.36.0.14:8080/`). Passwords then cross the
network unencrypted, so use it only for a quick internal look.

## Accounts

* The demo database is a copy of the live `vin_central`. **Everyone keeps their existing login and password.**
* The development logins that share a password published in the repository (`*@local.test`) are switched off on every copy.
* **To add a user:** sign in as an admin, open **Admin > Users**, choose **Add user**, and pick the role
  (expert, admin; only a superadmin can create a superadmin). To remove access, deactivate the user there.
* Users added in the demo exist **only in the demo**. A refresh from live (below) replaces the demo database, and users that
  exist only in the demo are lost. Add them to live as well, or add them again after a refresh.

## What is switched off in the demo

| Feature | State | How to switch it on later |
| --- | --- | --- |
| Scrape buttons (AutoHelperBot, myauto, Copart, IAAI, imports, discovery scan) | off by default: every schedule is disabled and pending scrape jobs are cancelled when the copy is made | `tools/demo/scrapers.sh on` (restarts the demo Nest), then `tools/demo/ahb-worker.sh start` for a worker that takes AutoHelperBot jobs. Copart, IAAI and myauto jobs fail from this host (hCaptcha, Cloudflare), as on stage. `scrapers.sh off` switches the buttons off again |
| Chat assistant (`/chat/`) | answers "not configured" until it has a key | put an `ANTHROPIC_API_KEY=` line in `~/platform/env/demo-assistant.env` (mode 600; its own file, so it does not also switch on the paid AI assessment), then `tools/demo/supervisor.sh restart demo-nest`. Caps: $5 per user and $20 per day (`ASSISTANT_USER_DAILY_CAP_USD` / `ASSISTANT_DAILY_CAP_USD` in `demo-api.env` override them) |
| Paid AI assessment (Anthropic) | off: `ANTHROPIC_API_KEY` is blank | put the key in `~/platform/env/demo-api.env`, then `tools/demo/supervisor.sh restart demo-nest` |
| CarFax reports | off: `CARFAX_USER` / `CARFAX_PASSWORD` blank | same, with those two keys |
| Auction API (API Auctions) | off: `APIAUCTIONS_API_TOKEN` blank | same, with that key |
| Scheduler (nightly pipelines) | off (`SCHEDULER_ENABLED=false`) | not planned for the demo |
| Everything else (car lookup by VIN, prices, market, signals, dealers, admin, users) | on, from the frozen copy of the data | |

The spending caps from live are copied unchanged, so a paid key, once added, is still capped.

## Operating it (on the host: `ssh $VIN_HOST`, the account that owns ~/platform)

All commands are in `~/platform/tools/demo/` (sent there from the repository with `tools/sync-stage.sh --tools demo`).

| Task | Command |
| --- | --- |
| First-time secrets (JWT secret, ES256 key pair, cookie `vc_session_demo`; paid keys blank) | `gen-env.sh` (`--check` to verify, `--rotate` for new secrets; rotating signs everyone out) |
| Freeze a release from a built stage release | `freeze.sh <label> --from <stage label> --activate` |
| Copy live data and database into the demo (5-10 min, run detached) | `refresh-from-live.sh` |
| Start / stop | `up.sh` / `down.sh` |
| Restart after a new freeze or an env change | `supervisor.sh restart` (or `supervisor.sh restart demo-nest`) |
| A new freeze brought new migration files (health says `"migrations": false`) | `migrate.sh` (takes a dump first; `--status` to look), or a full `refresh-from-live.sh` |
| What is running | `status.sh` |
| End-to-end test with a throw-away login | `smoke.sh`, `browser-check.sh` |
| Open it to the network | `go-live.sh --bind 10.36.0.14 [--port 8080] [--trust-proxy IPs] [--cookie-secure] [--tls-cert F --tls-key F] [--origin URL] [--allow-plain-http] [--dry-run]` |
| Close it again (back to 127.0.0.1) | `go-dark.sh` |
| Scrape buttons on / off, as on stage | `scrapers.sh on` / `scrapers.sh off` / `scrapers.sh status` (setting in `~/platform/demo/features.env`) |
| AutoHelperBot worker for the demo (not under supervisor: not restarted after a reboot, not stopped by `down.sh`) | `ahb-worker.sh start` / `stop` / `status` / `health` |
| Survive a reboot (installs one cron line; needs the user's go-ahead) | `cp ~/platform/tools/demo/40-demo.cron.pending ~/platform/cron.d/40-demo.cron && bash ~/platform/tools/cron-install.sh --install` |

On a network bind (or with our own TLS) the demo Nest also listens on **127.0.0.1:8188**, plain http, loopback only: the chat
assistant's tools call the API as the signed-in user there (`ASSISTANT_SELF_URL`), because nothing answers on 127.0.0.1:8080 then.

`go-live.sh` restarts only the demo Nest. It then runs `tools/probe-exposure.sh` and checks that **only the demo port and sshd**
listen beyond loopback. If anything else is exposed, it puts the previous settings back and stops with an error. It never
binds `0.0.0.0` unless you pass `--all-interfaces`.

`go-live.sh` **refuses plain HTTP** on a network bind, because the session cookie would travel in cleartext. Use one of:

- the network team's HTTPS proxy in front: `go-live.sh --bind 10.36.0.14 --port 8080 --cookie-secure --trust-proxy <proxy IPs> --origin https://<domain>`
  (`--cookie-secure` without our own TLS also needs `--trust-proxy`);
- our own TLS: `go-live.sh --bind 10.36.0.14 --port 8080 --tls-cert FILE --tls-key FILE` (implies the Secure cookie and HSTS);
- a closed test network only: `--allow-plain-http` (logged, prints a warning; the cookie can be sniffed and replayed).

Also off on the demo, whatever the network: `/metrics` (`METRICS_ENABLED=false`), the legacy shared worker token
(`WORKER_TOKEN_LEGACY=false`), and, unless `scrapers.sh on`, every scrape or worker-queue button (`DEMO_PAID_OFF=true`: the API
answers 503 `provider_not_configured`, and `GET /api/collect/status` lets the web app disable the buttons). A paid source (API Auctions,
CarFax, the AI assessment) is on exactly when its key is in `demo-api.env`. All of this is set by `run.sh`.

The first start in full:

```
~/platform/tools/demo/gen-env.sh                                   # once
~/platform/tools/stage/stack.sh build <label>                      # if the stage release is not built yet
~/platform/tools/demo/freeze.sh <label> --from <label> --activate
setsid nohup ~/platform/tools/demo/refresh-from-live.sh > ~/platform/logs/demo/refresh.log 2>&1 < /dev/null &   # wait for "refresh done"
~/platform/tools/demo/supervisor.sh setup
~/platform/tools/demo/up.sh && ~/platform/tools/demo/smoke.sh      # loopback: http://127.0.0.1:8080
~/platform/tools/demo/go-live.sh --dry-run ...                     # then without --dry-run, once the network side is ready
```

## Rolling back

| What | How |
| --- | --- |
| Take the demo off the network | `go-dark.sh` (only the demo Nest restarts; it stays reachable on 127.0.0.1 through an ssh tunnel) |
| Stop the demo completely | `down.sh` (the database, release and secrets stay; `up.sh` brings it back) |
| Go back to the previous database copy | `rollback-db.sh` (swaps `vin_central_demo` and `vin_central_demo_prev`) |
| Go back to the previous release | `ln -sfn releases/<old label> ~/platform/demo/current && supervisor.sh restart` |
| Remove the demo entirely | `down.sh`; remove the cron line if it was installed (`rm ~/platform/cron.d/40-demo.cron && cron-install.sh --install`); then drop the databases `vin_central_demo`, `vin_central_demo_prev` on the stage cluster, and delete `~/platform/demo`, `~/platform/releases/demo-*-lab` and `~/platform/env/demo-*.env` |

Nothing on the live system needs undoing. The demo only reads live: a `pg_dump` of `vin_central` in a read-only session,
and an `rsync` from the live data root.

## Where things are

| Path on the host | What |
| --- | --- |
| `~/platform/demo/current` -> `releases/<label>` | the frozen release: `api/` (dist, production node_modules, `demo-main.js`), `web/`, `chat/`, `models/`, `bootstrap/`, `lab` -> `~/platform/releases/demo-<label>-lab/backend`, `RELEASE.txt`, `FILES.sha256` |
| `~/platform/demo/net.env` | bind address, port, proxy, cookie and TLS settings (no secret; written by go-live.sh and go-dark.sh) |
| `~/platform/env/demo-*.env` | the demo secrets (mode 600): `demo-api.env`, `demo-models.env`, `demo-batch.env`, `demo-service-tokens.env` |
| `~/platform/demo/db/` | the last three read-only dumps of live (mode 600, 20 MB each) |
| `~/platform/logs/demo/` | `nest.log` (JSON), `models.log`, worker logs, `supervisord.log`; rotated at 20 MB, 5 kept |
| `~/platform/demo/exposure/` | the go-live / go-dark exposure proofs |
| stage cluster `127.0.0.1:5434` | databases `vin_central_demo` and `vin_central_demo_prev` |

Every demo process carries `VIN_DEMO=1` and its `VIN_PLATFORM_ROLE` (api, estimate, batch, tailer, supervisor), so the host
watchdog spares it. None of them carries `VIN_STAGE=1`. When memory runs low, the demo's own guard stops **stage** processes
first, and stops demo workers only if no stage process is left (below 6 GB free). The demo web and API processes are never
stopped by it.
