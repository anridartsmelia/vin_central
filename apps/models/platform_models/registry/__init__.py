"""The model registry of the platform: adopt the data root, hold one 'serving' pointer, promote and roll back.

    from platform_models.registry import adopt, promote, db
    adopt.adopt(root, ...)            promote.promote(root, set_id, golden_runner=...)      promote.rollback(root)
    db.read_serving(conn)             -> the serving set a reader (the Python API) loads from

Sub-modules are imported on first use (so `python -m platform_models.registry.golden` does not import itself twice, and a pure
script can use `tree` and `scan` without psycopg). The pure parts (tree, scan, golden.evaluate, current) need only the standard
library and pyarrow; db and promote need psycopg. See README.md.
"""
import importlib

_SUBMODULES = ("adopt", "current", "db", "golden", "promote", "scan", "tree")
_EXPORTS = {"DriftError": "db", "RegistryError": "db", "GateFailed": "promote", "GateParams": "promote"}


def __getattr__(name):
    if name in _SUBMODULES:
        return importlib.import_module(f".{name}", __name__)
    if name in _EXPORTS:
        return getattr(importlib.import_module(f".{_EXPORTS[name]}", __name__), name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
