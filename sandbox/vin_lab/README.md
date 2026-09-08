> **Superseded — 2026-09-07.** This prototype validated the approach and is kept only as a
> reference. The shipped implementation lives in `apps/backend/src/ai/` and
> `apps/frontend/src/features/ai/`; see `docs/architecture/AI_ARCHITECTURE.md` §15b.
> Nothing here runs in production and nothing depends on it.

# vin-lab — AI sandbox

Interactive harness for the AI phase: give it a VIN, it gathers every source
from the platform database, builds a profile, and generates two reports.

Deliberately separate from `apps/` — this is for iterating on prompts, schemas
and policy in seconds, not production code. Everything it validates is meant to
graduate into `apps/backend/src/ai/` once the shape settles. See
[`docs/architecture/AI_ARCHITECTURE.md`](../../docs/architecture/AI_ARCHITECTURE.md).

## Setup

```bash
cd sandbox/vin_lab
python3.12 -m venv .venv           # the SDK needs Python >= 3.10
.venv/bin/pip install -U pip
.venv/bin/pip install -r requirements.txt
cp .env.example .env               # then fill in ANTHROPIC_API_KEY
```

`.env` is gitignored and every other value already has a working default, so
the API key is the only thing you need to supply. Real environment variables
override the file, so `ANTHROPIC_API_KEY=sk-ant-... ./run.sh` works for a
one-off run too.

## Use

### Web UI

```bash
./web.sh          # then open http://localhost:8800
```

Type a VIN or click one of the pre-filled buttons. Progress streams as each
stage completes; the finished page shows the verdict, all five doll criteria,
the damage findings table, the photos that were analysed, and the run cost.

Every analysis is kept. **Previous analyses** lists them newest-first — click one
to replay it instantly with no API calls, and **Download PDF** exports a
print-ready A4 report.

### CLI

```bash
./run.sh                             # interactive: type a VIN
./run.sh 1GKS1FKT7NR214765           # one-shot
./run.sh --list                      # VINs in the DB with the richest data
./run.sh --profile-only VIN          # gather + print the profile, zero API calls
./run.sh --pdf VIN                   # also export a PDF
./run.sh --history                   # list stored analyses
```

Interactive session:

```
vin> 1GKS1FKT7NR214765

── 1GKS1FKT7NR214765
[1/5] gathering sources…
      2022 GMC Yukon XL
      copart 1 lot(s) · apiauctions 5 sale(s), 54 photo(s) · carfax report on file
[2/5] reading CarFax…
      converted CarFax_1GKS1FKT7NR214765.pdf (22,156 chars of markdown)
[3/5] guarantee assessment (claude-opus-5, effort=high)…
      ELIGIBLE_DOLL_RISK  HIGH_MILEAGE, DOLL_CANDIDATE
[4/5] downloading + downscaling photos (max 8)…
      8 photo(s), ~118 KB each at 1024px
[5/5] damage analysis (effort=max)…
      6 finding(s), 2 restoration sign(s), hidden-damage risk moderate

  ✓ out/1GKS1FKT7NR214765/guarantee.md
  ✓ out/1GKS1FKT7NR214765/damage.md
```

Each run gets its own timestamped directory and is never modified — re-running a
VIN creates a new record, so "what did we decide, and when?" always has an
answer:

```
out/<VIN>/<YYYYmmdd-HHMMSS>/
  assessment.json   the structured record — the source of truth
  guarantee.md      report 1
  damage.md         report 2
  usage.md          tokens and cost
  report.pdf        rendered on demand
```

`assessment.json` is what history and PDF export read, so a template change
re-renders every past run with no further API calls.

## The two reports

**`guarantee.md`** — verdict (`REJECTED` / `ELIGIBLE` / `ELIGIBLE_DOLL_RISK`) with
reason codes, canonical damage mapping, all five doll criteria assessed
individually with their evidence, data-coverage gaps, and reasoning in English
and Georgian.

**`damage.md`** — per-part findings from the photos (part, damage type, severity,
repair vs replace, confidence, which photo), parts implied but not visible,
signs of prior repair, hidden-damage risk, and which camera angles were missing.

## Two rules the code enforces

**No prices, ever.** The damage schema has no currency field and the system
prompt forbids it. The model identifies parts and operations; a pricing table
turns that into money. A hallucinated estimate becomes a real commitment.

**Facts from the database, prose from the model.** Every number in the reports is
rendered from the gathered profile. Claude writes the narrative sections only —
it is never asked to restate a mileage figure or a damage code.

## Token discipline

| Lever | Effect |
| --- | --- |
| CarFax PDF → markdown via MarkItDown | text instead of document tokens |
| Photos downscaled to 1024px, JPEG q82 | 60–80% of vision tokens |
| System prompts carry a cache breakpoint | identical across VINs, so they cache |
| `--profile-only` | iterate on gathering with zero API spend |

`usage.md` reports tokens and USD per call, so the cost of a prompt change is
visible immediately.

## Environment

| Var | Default | Meaning |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | — | read by the SDK itself; never passed through our code |
| `DATABASE_URL` | `postgres://vin:vin@localhost:5432/vin_central` | read-only access |
| `VINLAB_MODEL` | `claude-opus-5` | |
| `VINLAB_EFFORT` | `high` | `low`…`max`; damage analysis always uses `max` |
| `VINLAB_MAX_IMAGES` | `8` | photos sent to the vision call |
| `VINLAB_DOWNSCALE_PX` | `1024` | longest edge before encoding |
| `VINLAB_OUT` | `./out` | report directory |

## Layout

```
cli.py                interactive REPL + one-shot
vinlab/config.py      env-driven settings
vinlab/profile.py     gather all sources for a VIN → VehicleProfile
vinlab/media.py       photo fetch/downscale, CarFax PDF → markdown
vinlab/schemas.py     pydantic structured-output schemas
vinlab/claude.py      SDK client, request params, cost accounting
vinlab/reports.py     the two prompts
vinlab/render.py      assessment → markdown
```

## Known limits

- **Read-only.** Writes nothing to the platform database; assessments are files.
- **Local CarFax only.** A `gdrive:` storage ref is skipped with a note.
- **Policy is inline** in `reports.py`, not the versioned ruleset from the
  architecture doc — that is the point of a sandbox, but it means results here
  are not reproducible the way production assessments must be.
- **Repeat-auction detection is unavailable.** The database holds a single
  auction snapshot, so doll criterion #3 cannot fire until the historical
  archive is loaded.
