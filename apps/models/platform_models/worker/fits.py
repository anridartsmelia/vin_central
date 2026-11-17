"""The champion fits of the demand-lab library: load them from disk, or fit what is missing. Host only; imports the library (after the startup assert).

The library keeps one fitted model per (target, approach, fit key) in memory (`estimate._FITS`) and on disk
(`<central>/results/models/<target>/<approach>__<key>.pkl`, cloudpickle). The key is a hash of the target's rows, its code and library versions, so after a code change
(or new data) the old files are simply not the ones asked for, and a request that needs a missing one would make the library start a fit in a background thread of the
API process. That is what the platform must never do. So:

    load(allow_fit=False)   the ESTIMATE worker: every fit the current key names must already be on disk; the ones that are not are listed as `missing`, nothing is fitted,
                            and the worker does not claim price jobs until `missing` is empty (it asks for the warm job instead)
    load(allow_fit=True)    the WARM job (batch worker, a child process): the same walk, fitting what is missing under the library's own fit lock and file lock
                            (the library's `_fitted`, unchanged), writing the pickle beside the others

The walk is the library's own `estimate.warm()` written out so that it can say how each fit was obtained: `memory`, `disk` or `fitted`. "Zero refits on a restart" is
the statement `fitted == 0` of this report. The library's functions are private (leading underscore); they are used as they are because the library is the staged,
UNMODIFIED copy (makes them public and replaces this module's walk).

The library's `warm_async` is replaced by a no-op here: a miss in `_fitted(inline=False)` calls it before raising Warming, and the library's warm thread would
fit every approach inside this process.
"""
from __future__ import annotations

import gc
import importlib
import importlib.util
import time
from dataclasses import asdict, dataclass, field
from typing import Callable

from . import common


def _no_warm(snap=None) -> bool:
    return False


def import_library():
    """The library's price-by-VIN module, with the background warm-up disabled and, when the shim exists, its in-process resolver installed (applied identically in
    every process that prices a car: platform_models/compat/__init__.py). Call after startup_assert.enforce()."""
    est = importlib.import_module("demandlab.vinprice.estimate")
    est.warm_async = _no_warm
    if importlib.util.find_spec("platform_models.compat") is not None:
        install = getattr(importlib.import_module("platform_models.compat"), "install", None)
        if callable(install):
            install()
    return est


@dataclass
class FitReport:
    derived: str
    central: str
    as_of: str
    allow_fit: bool
    loaded: int = 0                                   # from memory or disk
    fitted: int = 0
    missing: list[str] = field(default_factory=list)  # 'target/approach' of the fits that are not on disk (allow_fit=False)
    failed: list[str] = field(default_factory=list)   # 'target/approach: error' of fits that raised
    entries: list[dict] = field(default_factory=list)
    seconds: float = 0.0
    touch_errors: list[str] = field(default_factory=list)
    rss_mb: float = 0.0
    datasets: dict = field(default_factory=dict)      # target -> rows

    @property
    def ok(self) -> bool:
        return not self.missing and not self.failed

    def brief(self) -> dict:
        d = asdict(self)
        d["entries"] = len(self.entries)
        d["ok"] = self.ok
        return d


def eligible(est, name: str, mod, app) -> bool:
    """The approaches the library's warm() walks: everything that runs in this process (not the neural and foundation families, and not the external 'new' ones)."""
    return not (app.family in est.GPU_FAMILIES or (name == "new" and app.family == "external"))


def plan(est) -> list[tuple[str, str]]:
    return [(name, a) for name in est.TARGETS for a, app in est.load_target(name).APPROACHES.items() if eligible(est, name, None, app)]


def load(*, allow_fit: bool, progress: Callable[[float, str], None] | None = None, check: Callable[[], None] | None = None, as_of=None,
         touch: bool = True) -> FitReport:
    """Walk every target and approach (see the module docstring). Raises whatever `check` raises (cancel); never raises for a missing or failing fit."""
    import pandas as pd

    est = import_library()
    from demandlab.vinprice.snap import latest
    snap = latest()
    when = est._as_of(as_of)
    rep = FitReport(derived=snap.derived.name, central=snap.central.name, as_of=when.date().isoformat(), allow_fit=allow_fit)
    todo = plan(est)
    total = max(1, len(todo))
    t_all = time.time()
    n = 0
    for name in est.TARGETS:
        mod = est.load_target(name)
        with est._LOCKS[name]:
            df, dkey = est._dataset(name, snap)
        rep.datasets[name] = int(len(df))
        train = df[(pd.to_datetime(df["t"]) < when).to_numpy()]
        done: dict = {}
        for a, app in mod.APPROACHES.items():
            if not eligible(est, name, mod, app):
                continue
            if check is not None:
                check()
            if progress is not None:
                progress(n / total, f"{name}.{a}")
            t0 = time.time()
            try:
                key = est._fit_key(name, a, train, dkey)
                fitted, how, sec = est._fitted(name, mod, a, app, train, dkey, snap, done, inline=allow_fit)
                done[a] = fitted
                if how == "fitted":
                    rep.fitted += 1
                else:
                    rep.loaded += 1
                rep.entries.append({"target": name, "approach": a, "how": how, "seconds": round(time.time() - t0, 3), "key": key})
            except est.Warming:
                rep.missing.append(f"{name}/{a}")
                rep.entries.append({"target": name, "approach": a, "how": "missing", "seconds": round(time.time() - t0, 3)})
            except Exception as e:  # noqa: BLE001 - one broken fit must not hide the others; the report says which
                rep.failed.append(f"{name}/{a}: {type(e).__name__}: {str(e)[:160]}")
                rep.entries.append({"target": name, "approach": a, "how": "failed", "seconds": round(time.time() - t0, 3)})
            n += 1
    if touch and rep.ok:
        _touch(est, snap, rep)
    if progress is not None:
        progress(1.0, "done")
    rep.seconds = round(time.time() - t_all, 2)
    rep.rss_mb = round(common.rss_mb(), 1)
    return rep


def _touch(est, snap, rep: FitReport) -> None:
    """What estimate.warm() does after the fits: build the small caches the first lookup would otherwise build (lag tables, engine inputs, samples, costs)."""
    steps = [("arrival_lag", lambda: est.arrival_lag(snap)), ("sale_lag", lambda: est.sale_lag(snap)),
             ("engine_inputs", lambda: importlib.import_module("demandlab.vinprice.spec_economics")._engine_inputs(str(snap.derived))),
             ("sample_vins", lambda: est.sample_vins(snap)), ("readings", lambda: est._readings(str(snap.central))),
             ("landed_costs", lambda: est.landed_costs(snap)), ("spell_months", lambda: est._spell_months(str(snap.derived)))]
    for name, fn in steps:
        try:
            fn()
        except Exception as e:  # noqa: BLE001 - the same best effort as the library's warm()
            rep.touch_errors.append(f"{name}: {type(e).__name__}: {str(e)[:120]}")


def release() -> None:
    """Drop the library's in-memory fits and datasets (a long-lived process after a pointer move)."""
    est = importlib.import_module("demandlab.vinprice.estimate")
    est._FITS.clear()
    est._DATA.clear()
    gc.collect()


def matches_pointer(serving: dict, rep: FitReport) -> str | None:
    """None when the library's newest snapshots are the ones the registry's serving set names; otherwise why not (the library picks `newest by name`, the caveat)."""
    d, c = (serving.get("derived") or {}).get("label"), (serving.get("central") or {}).get("label")
    if d != rep.derived or c != rep.central:
        return f"the library's newest snapshots are derived {rep.derived} and central {rep.central}; the serving set names derived {d} and central {c}"
    return None
