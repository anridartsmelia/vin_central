# Legacy test runner

The demand-lab (18 files) and VIN Oracle (3 files) tests are plain-assert scripts with their own printer. They are not edited.
`run_legacy_tests.py` runs each as a subprocess on the STAGED library and judges it from its exit code and its `ok` / `FAIL` lines
and summary. Everything runs on the GPU host: `tools/ci/models.sh test` (single entry), `tools/ci/models.sh verify` or
`tools/ci-host.sh P1.4` (the whole package verification).

| File | Purpose |
| --- | --- |
| `run_legacy_tests.py` | the runner; isolation (whitelisted environment, no vin-central .env, closed Oracle port, no bytecode, startup assert first) |
| `selftest.py` | parser and judge on canned output of every printer style |
| `golden_check.py` | golden Camry, champions, policy pick and baseline parity, in-process on the staged library |
| `env/make_lock.py` | writes `apps/models/requirements.lock` (pins plus every PyPI sha256) |
| `env/compare_freeze.py` | new venv freeze vs lock vs live freeze, only the recorded changes allowed |
| `env/lab_hashes.py` | the modules hashed into the fit key (generated from `estimate.py`): staged == live mirror |

Facts a later package needs: the staged library is `~/platform/releases/p14/lab/backend/demandlab` (label `p14`), found by
`PYTHONPATH`, never installed; `lab/backend/data` is a symlink to `~/platform/data`; `platform_models.startup_assert.enforce()` must be
the first call of every service; `eval "$(tools/ci/models.sh env)"` gives a shell the same arrangement.
