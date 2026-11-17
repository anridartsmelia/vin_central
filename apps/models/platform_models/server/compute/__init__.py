"""The compute path of the Python API: per-car answers come from a cache, a job, or a 202 - never from fitting inside the request.

    GET /m/lab/vinprice            (published; mounted at /m/lab/api/vinprice)
    GET /m/lab/vinprice/estimate

Before this package the two routes called the library inline: a fit that no process held started a background thread INSIDE the API process, the answer
carried the library's own `warming` flag in a 200 body, and eight viewers of one car meant eight computations of about 6.6 s on one GIL. Now (
class 3; docs/contracts/jobs-202.md):

    1. the request is validated with the library's own signature, the car is resolved (the library's `resolve` or `manual`), and the cases the library answers
       without any model (not a car, VIN unknown, a refused model) are answered at once, exactly as the library does;
    2. K = sha256 of the canonical inputs (keys.py); models.estimate_cache has K -> 200, X-Served-From: cache;
    3. a miss: if no estimate worker has the champion fits loaded -> 202 `warming` (reason fits_loading, with the warm job's id when one exists), never a verdict;
       otherwise ops.enqueue('price.estimate', queue 'estimate', dedupe_key 'price.estimate:K'): eight identical requests share ONE job;
    4. wait up to 2.5 s on LISTEN ops_job_done (store.JobWaiter); the cache row is the truth, the notification only wakes the waiter;
    5. still no row: 202 `pending` with job_id, status_url (Nest answers the poll), eta_s, queue_position, Retry-After. Repeating the request answers 200 from the cache.

Where it hooks in. platform_models.server.app builds the application and mounts the library's routes (not edited here). `install(app, gate)` (called by
`platform_models.server.compute.asgi:app`, the entry point that replaces `platform_models.server.app:app` in deploy/services.yaml) puts these two routes in FRONT
of the mounted library routes and replaces the library's background warm-up with a no-op. Two lines in app.py (`from .compute import install` and
`install(app, gate)` after `legacy_mount.mount(...)`) would do the same without the wrapper; the integrator decides.

The package imports nothing heavy: `install` and the submodules import FastAPI, psycopg and the library when they are used.
"""
from __future__ import annotations


def install(app, gate):
    """Mount the compute routes in front of the library's. `gate` is the dependency list app.py gives every guarded router."""
    from .routes import install as _install
    state = _install(app, gate)
    # The VIN router prices through pricing.pricer(); give it this package's cache, queue and wait (vin_pricer.py). Absent VIN router: nothing.
    import importlib.util
    if importlib.util.find_spec("platform_models.server.vin") is not None and not state.get("vin_pricer"):
        from . import vin_pricer
        state["vin_pricer"] = vin_pricer.install()
    return state
