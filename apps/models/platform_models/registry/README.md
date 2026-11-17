# platform_models.registry

The model registry and the serving pointer. Every directory of the data root is a row with a sha256, every fit pickle is a row with a
sha256, one `snapshot_set` says which directories belong together, and `models.pointer` says which set is **serving**. Promotion runs
gates and flips the pointer in one transaction; rollback flips it back. Host only (nothing here runs on the laptop).

```
python -m platform_models.registry scan            # pure: what adopt would register (no database)
python -m platform_models.registry adopt           # register directories, fits and the serving candidate set (idempotent)
python -m platform_models.registry status          # pointer, sets, counts, CURRENT.json consistency
python -m platform_models.registry verify          # recompute every registered hash from the files
python -m platform_models.registry promote [ID]    # gates, then the pointer move (+ NOTIFY serving_changed, + CURRENT.json)
python -m platform_models.registry rollback        # swap serving and previous
python -m platform_models.registry write-current   # rewrite CURRENT.json from the pointer
python -m platform_models.registry tree DIR --kind derived   # the tree hash of a directory (cross-check with sha256sum)
```

Environment: `DATABASE_URL_BATCH` (role `vin_batch`; the DSN is read from `~/platform/env/stage-batch.env` by the caller and never
printed), `--root` or `VIN_DATA_ROOT` (default `~/platform/data`), `DEMAND_LAB_HOME` (staged lab backend, for `promote`; `eval
"$(tools/ci/models.sh env)"` sets it with `PYTHONPATH`). `REGISTRY_REQUIRE_PORT=5434` makes every connection refuse any other port.

## What is registered

| kind | directory (under the data root) | hash covers | notes |
| --- | --- | --- | --- |
| `warehouse` | `snapshots/<id>` | all files | frozen warehouse extract; its 16 assertions are part of the golden gate |
| `derived` | `derived/<id>` | all files except locks | panels, spells, backtest cells and outcomes |
| `central` | `vincentral/<id>` | all files except `results/` | frozen vin-central tables |
| `results` | `vincentral/<id>/results` | all files except `models/` | leaderboards, cells (mutable library output, still hashed) |
| `reference` | `reference` | all files | label = first 16 hex of the hash; the set's `reference_hash` is the full hash |
| `checkpoints` | `checkpoints/<set>` | **names and sizes only** | never read (weights are gigabytes); absent on stage |
| fits | `vincentral/<id>/results/models/<target>/<approach>__<fit_key>.pkl` | per file | `models.model_version` rows |

Not registered, only listed as `unregistered`: anything else at the top level (`dealers/` is PII and belongs to the nightly pipeline; it is never read).

**The tree hash** is `sha256` over the sorted lines `"<file sha256>  <relative path>\n"` (that is `sha256sum` output), so it can be
recomputed with no code from here:

    cd DIR && find . -mindepth 1 \( -name '.*' -o -name '*.tmp' -o -name '*.partial' -o -name __pycache__ \) -prune -o -type f -printf '%P\n' \
      | LC_ALL=C sort | xargs -d '\n' sha256sum | sha256sum

(for `central` also prune `./results`, for `results` also prune `./models`). Locks and temp files are excluded because the library
touches `.<approach>.lock` files even when it only reads a fit. Symlinks inside a registered tree are an error.

**The serving candidate** is chosen by the library's own rules: the newest `derived` directory that has `backtest/cells_market.parquet`
(`demandlab.api._latest`), the newest `vincentral` directory with a `manifest.json` (`demandlab.vinprice.snap.latest`), the reference
directory, and the warehouse snapshot named by the derived directory's `panel_manifest.json`. The golden gate re-checks that the staged
library really resolves to the same two directories.

**Champions** (`model_version.is_champion`) are the newest fit (by mtime) of the rank-1 approach of each target's leaderboard; the auction
board is empty, so the provisional board answers (the library's rule) and the row says `validated: false` (decision D13). Which of the
(up to three) kept fits the library loads is decided by its fit-key hash; the gate compares the registry flag with the files the library
really loaded during the measurement and refuses on a mismatch.

## promote(): the gates

1. **integrity** every registered directory of the set and every fit of the set still has its registered sha256 (recomputed);
2. **freshness** derived data at most 21 days old, central at most 7, and not older than the serving set (`--allow-older` to downgrade);
3. **rowcount** no table of the central snapshot or the derived panels lost more than 20% of its rows against the serving set, none disappeared;
4. **golden** the staged library is measured in a child process (whitelisted environment, no database credential, startup assert first):
   engine golden Camry s3 = $6,437 and its ten sibling numbers (`golden/price_assertions.json`), `/api/price` Camry [XV50] 2015 /
   120,000 km = $6,762, the champions resale `blend`, new `blend_hedonic_gbm`, auction `gbm_noretail` (through the leaderboard routes and
   through the VIN estimate route), the market policy pick `mixture_equal`, and the 16 snapshot assertions of the warehouse snapshot
   (`golden/snapshot_assertions.json`; `hard` ones block, `drift` ones are reported). The numbers are in `golden_spec.json`;
   altering one makes the gate fail. The library must serve the set being promoted, else the gate refuses (fail closed);
5. **fits_registered** every fit the library loaded is a registry-listed file, and the champion flags match the files it loaded;
6. **unchanged_by_measurement** the registered trees still have their hashes after the measurement (the library wrote nothing into the set).

Then, in ONE transaction under an advisory lock: `previous` := the set that served, `serving` := the candidate, set statuses
(`retired` / `serving`), `promoted_at`, the gate results in `snapshot_set.assertions`; the trigger on `models.pointer` sends
`NOTIFY serving_changed` at commit. `CURRENT.json` (a file mirror of the pointer) is staged before the commit and renamed over after it.
If the pointer moved while the gates ran, the promotion is refused ("run promote again"). `rollback` swaps `serving` and `previous` in
one transaction after a cheap integrity check of the previous set; promoting the serving set again records the gate results and moves nothing.

## Readers

The Python API (role `vin_models`, SELECT only) calls `db.read_serving(conn)`: the serving set, its directories (rel_path relative to
the data root, sha256), `previous_snapshot_set_id`. It re-reads on `NOTIFY serving_changed` and every 30 s (plan section 4e); the hot swap
itself comes later. A process without a database reads `<data root>/CURRENT.json`.

## Files

`tree.py` hashing · `scan.py` data root to plans · `db.py` Postgres · `adopt.py` · `current.py` CURRENT.json · `golden.py` +
`golden_spec.json` the golden gate (measure and judge) · `promote.py` gates, promote, rollback, verify, status · `__main__.py` CLI ·
`rollback-stage.sql` undo on stage · `tests/` (`test_pure.py` 37 tests, `test_db.py` 32 tests on a scratch database, `flip_real.py`).
Verification: `tools/ci-host.sh P1.3`.
