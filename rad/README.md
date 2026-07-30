# rad — Copart inventory CSV exporter

Logs into Copart, runs the homepage **Search inventory** search, clicks **Export**,
and saves the resulting CSV into `rad/data/`.

## Setup (one time)

```bash
cd rad
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m playwright install chromium
```

## Credentials

```bash
cp .env.example .env
# then edit .env and fill in COPART_EMAIL and COPART_PASSWORD
```

`.env` is gitignored and never committed.

## Run

```bash
source .venv/bin/activate
python scraper.py
```

The browser opens visibly (recommended — Copart's bot detection is friendlier to a
real window). The CSV lands in `rad/data/copart_inventory_<timestamp>.csv`.

## How the flow works (important)

Copart runs two login surfaces mid-migration. Logging in on the standalone
`/login` page authenticates a *different* app than the one that owns Search
results + Export, so that path leaves the results page logged-out.

Instead this script **authenticates on the export page itself**:

1. Homepage → click **Search inventory** → results page (carries a session `qId`).
2. Click **Export** → Copart pops its **"Member sign in" modal** (logged out).
3. Fill the modal (email `#email-member-number`, password `#member-password`,
   submit button labelled **"Continue"**) → authenticated on the same app.
4. Click **Export** again → the CSV downloads into `rad/data/`.

## Notes / known caveats

- **~1000-row export cap:** Copart's Export returns at most ~1000 rows regardless
  of how many results the search shows ("100,000+"). Narrow with
  `COPART_SEARCH_QUERY` in `.env`, or add sort/filters, to get the slice you want.
- **Session reuse:** cookies persist in `.pw-profile/`. If a run is already logged
  in, the modal won't appear and it downloads directly.
- **Bot detection:** Copart runs Imperva. If the modal stalls, a challenge may have
  appeared — solve it in the open window; the session is then remembered.
- **Selectors:** if Copart changes its markup, update the `*_SELECTORS` lists at the
  top of `scraper.py`. The modal submit is "Continue", not "Sign in".
