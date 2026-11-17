"""The platform's Python API: ONE FastAPI process that mounts the demand-lab routes unchanged.

Entry point (deploy/services.yaml):  uvicorn platform_models.server.app:app --host $HOST --port $PORT --workers 1

Modules (each is small and has one job; nothing here edits the demand-lab library):

    app.py          builds the application: startup assert, middleware, routers, error envelope, lifespan
    identity.py     ES256 verifier for X-Platform-Identity, the per-route policy table, the guard dependency, the error envelope
    legacy_mount.py the 29 library routes under /m/lab (analyst and narrate are not mounted), plus the path alias table
    cards.py        /m/models, /m/models/{card_id}, /m/glossary with ETag
    ops.py          the ops JSON (monitor, training, outcomes, policy, snapshots, runs), the rewritten legacy pages, the run actions
    readiness.py    /livez, /readyz and the store built at startup under a lock
    hotswap.py      the pointer watcher (poll plus NOTIFY serving_changed) and the side-by-side store swap
    limits.py       per-class in-flight limits that answer 429 instead of queueing
    logging.py      one JSON line per request, request ids

Importing this package imports nothing heavy; the library is imported by app.py after the startup assert has passed.
"""
