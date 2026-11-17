# vinworker — VIN Central scraper worker

Python application that runs the browser scrapers (Copart, IAAI, myauto.ge,
AutoHelperBot) as jobs from the backend's Postgres-backed queue. It supports
long-running worker pools, parallel workers, an optional local interval
scheduler, and manual triggers — from the CLI or the Admin → Workers UI.

```
apps/scrapers/
├── vinworker/                  the application package
│   ├── cli.py                  vinworker start / trigger / run / jobs / health
│   ├── config.py               env-driven Settings (.env loaded once)
│   ├── backend.py              HTTP client for /api/worker-api/* (X-Worker-Token)
│   ├── worker.py               claim → run handler → complete loop
│   ├── supervisor.py           N worker processes, restart on crash, SIGTERM drain
│   ├── scheduler.py            optional local interval scheduler (enqueue-only)
│   └── handlers/               one module per source (myauto, copart, iaai, ahb)
├── scraper.py                  standalone Copart CSV exporter  ┐ spawned by the
├── iaai_scraper.py             standalone IAAI CSV exporter    │ copart/iaai
├── myauto_scraper.py           myauto.ge listing scraper       │ handlers and by
├── autohelperbot_scraper.py    per-VIN detail scraper          │ the backend's
├── autoastat_scraper.py        autoastat (manual use)          ┘ RAD_DIR dev path
├── worker.py                   back-compat shim (`python worker.py` → vinworker start)
├── pyproject.toml              package + `vinworker` console script
└── data/                       scrape output (gitignored)
```

## Setup (one time)

```bash
cd apps/scrapers
python3 -m venv .venv && source .venv/bin/activate
pip install --upgrade pip       # editable installs need pip >= 21.3 (PEP 660)
pip install -e .
python -m playwright install chromium   # once per machine, ~1 min
cp .env.example .env            # fill credentials + BACKEND_URL + WORKER_TOKEN
```

> The `pip install --upgrade pip` step is not optional on macOS: the system
> Python 3.9 ships pip 21.2, which rejects `pip install -e .` with
> *"File setup.py not found … editable mode currently requires a
> setuptools-based build"*. CI uses `python:3.11-slim` and is unaffected.

## Running workers

```bash
vinworker start                                   # one worker, poll forever
vinworker start --workers 3                       # 3 parallel workers (3 Chromiums)
vinworker start --once                            # process ≤1 job, exit (CronJob mode)
vinworker start --workers 2 --schedule "myauto=60,copart=1440"   # + local scheduler
```

Parallelism semantics: the backend claims with `FOR UPDATE SKIP LOCKED` and
coalesces to **one live job per source**, so N workers means up to N
*different sources* scraping at once — never two Copart runs in parallel.
Workers finish the job in hand on SIGTERM (graceful drain); anything killed
mid-run is reaped by the backend's stale-job cron after 45 min.

## Manual triggers

```bash
vinworker trigger myauto --max-pages 20 --wait    # enqueue + block until done
vinworker trigger autohelperbot --vin 1N4AL3AP8EN388880
vinworker jobs                                    # recent queue activity
vinworker run copart                              # local run, NO queue/ingest
vinworker run myauto --headful --max-pages 2      # watch the browser, debug
vinworker health                                  # backend reachable? token ok?
```

`trigger` goes through the queue (any worker picks it up, result is ingested
into the DB). `run` executes the scraper in-process right here — output stays
in `data/` — for testing logins and selectors.

## Scheduling

Two mechanisms, both funneling into the same queue (coalescing makes them
safe to combine):

1. **Backend schedules** (primary): Admin → Workers → per-source interval
   toggle. Dispatched by the backend's cron every minute.
2. **Local scheduler** (optional): `--schedule "src=minutes,…"` or
   `SCHEDULES=` env — for standalone operator machines. Enqueue-only; never
   runs scrapes directly.

## Environment

| Var | Default | Meaning |
| --- | --- | --- |
| `BACKEND_URL` | `http://localhost:3001` | backend the worker claims jobs from |
| `WORKER_TOKEN` | — (required) | shared secret, must match the backend |
| `WORKERS` | `1` | parallel worker processes per `vinworker start` |
| `POLL_SECONDS` | `10` | queue poll interval |
| `HEADLESS` | `true` | headless Chromium (use `false` / `run --headful` to debug) |
| `SCHEDULES` | empty | local scheduler spec, e.g. `myauto=60,copart=1440` |
| `WORKER_ID` | hostname | shows up in logs + job rows |
| `SCRAPERS_HOME` / `DATA_DIR` | auto | script + output locations (rarely needed) |
| `COPART_* / IAAI_* / AUTOHELPERBOT_* / AUTOASTAT_*` | — | site credentials |

## Docker / Kubernetes

The image (see `Dockerfile`) runs `vinworker start`; `WORKERS=N` gives in-pod
parallelism. In k8s (`deploy/k8s/worker.yaml`) prefer scaling `replicas`
(one worker per pod) — raise `WORKERS` only with a bigger resource box.

---

## Scraper-specific notes (hard-won, keep updated)

### Copart (`scraper.py`)
Copart runs two login surfaces mid-migration. Logging in on the standalone
`/login` page authenticates a *different* app than the one that owns Search
results + Export — that path leaves the results page logged out. The script
therefore **authenticates on the export page itself**:

1. Homepage → **Search inventory** → results page (carries a session `qId`).
2. Click **Export** → the **"Member sign in" modal** pops (when logged out).
3. Fill the modal (`#email-member-number`, `#member-password`, submit button
   labelled **"Continue"** — not "Sign in") → authenticated on the same app.
4. Click **Export** again → CSV downloads into `data/`.

Caveats: the Export endpoint caps at **~1000 rows** regardless of result
count — narrow with `COPART_SEARCH_QUERY`; cookies persist in `.pw-profile/`
(a logged-in run skips the modal); Imperva bot checks may stall the modal —
solve once in a visible window (`HEADLESS=false`), the session is remembered;
if markup changes, update the `*_SELECTORS` lists at the top of `scraper.py`.

### IAAI (`iaai_scraper.py`)
OIDC login on `login.iaai.com`. After submitting, verify a **positive
"Log Out" marker** — without a confirmed login the export silently returns
the guest-limited CSV.

The header now shows the member's name/initials and keeps Log Out inside
the collapsed account menu, so the marker matches a logout control's
`textContent` or `href`, not just visible text (job #8 failed on this).

### Headless on the Linux GPU host (10.36.0.14), measured 2026-10-19
- Python 3.14 cannot build `greenlet==3.0.3` (Playwright 1.47's pin). The
  venv is built from a micromamba Python 3.12: `~/envs/py312`.
- Chromium's system libraries (atk, cups, gbm, pango, cairo, X libs, alsa)
  are not installed and there is no sudo; they come from the micromamba env
  `~/envs/chromelibs` → `LD_LIBRARY_PATH=$HOME/envs/chromelibs/lib`.
- The host has no `/etc/fonts`; Chromium aborts in `FontCache` on the first
  text field ("Page crashed"). Fix: `FONTCONFIG_FILE=$HOME/envs/chromelibs/etc/fonts/fonts.conf`.
- Runner: `~/logs/fresh_lots_run.sh` (sets the above + `HEADLESS=true`,
  `PROFILES_DIR=~/scraper-profiles`, then `vinworker start --once` twice).
- **Blocked:** from this host both copart.com and iaai.com answer with an
  Imperva hCaptcha ("Additional security check is required") before any
  login. The scrapers stop there; do not try to get past it. Running these
  exports needs a source Imperva does not challenge (an operator machine).

### myauto.ge (`myauto_scraper.py`)
Cloudflare-challenged for plain server clients; the scraper waits out the
challenge in a persistent profile (`.pw-profile-myauto/`). VINs in listings
are masked — only a prefix is stored.

### AutoHelperBot (`autohelperbot_scraper.py`)
Needs the office VPN. Logs in, searches the VIN, scrapes the detail grid,
price-by-month and photos.
