"""vinworker — the VIN Central scraper worker application.

Runs browser scrapers (Copart, IAAI, myauto.ge, AutoHelperBot) as jobs from
the backend's Postgres-backed queue, with a supervisor for parallel workers,
an optional local interval scheduler, and a CLI for manual triggers.
"""

__version__ = "1.0.0"
