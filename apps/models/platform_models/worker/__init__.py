"""The workers of the models service: processes without a port that claim jobs from Postgres and write files and rows.

    python -m platform_models.worker.runner estimate      price.estimate jobs for the Python API (queue 'estimate'); fits preloaded; role vin_models
    python -m platform_models.worker.runner batch         vinprice.warm, backtests, registry.promote and .rollback (queue 'batch'); role vin_batch
    python -m platform_models.worker.runner gpu           neural and foundation jobs (queue 'gpu', capability gpu); role vin_batch
    python -m platform_models.worker.tailer               progress.jsonl -> models.run_event (role vin_batch)

Modules:  common (environment checks, resources, the database connection, JSON log lines), jobs (the ops.* SQL functions and the lease keeper), runner (the claim
loop, drain on SIGTERM, run rows and events), fits (loading and fitting the champion fits of the library), estimate / batch / gpu (the handlers), tailer.

Rules every process here keeps (plan sections 4, 7 and 10): it is started with VIN_PLATFORM_ROLE (estimate, batch, gpu or tailer; the host watchdog only ever
pauses batch and gpu), it imports the demand-lab library from the staged copy after the startup assert, it never talks to the live Oracle (VIN_ORACLE_URL is a closed
port), it holds only its own database role's DSN, and it never prints a credential. Nothing here edits the library.
"""
