"""A small pool of READ-ONLY connections as role vin_models.

Why not psycopg_pool: the locked environment (apps/models/requirements.lock) does not carry it, and the router needs four connections, a wait with a
limit, and a retry of a connection that went stale. About eighty lines are cheaper than a new locked dependency.

What a connection is:
  * the DSN comes from DATABASE_URL_MODELS (the key of ~/platform/env/stage-models.env); it is never printed, logged or put in an error text;
  * role vin_models, which has no privilege on any base table of `public` and can read only the views of the public contract (docs/data-dictionary.md);
  * autocommit and `default_transaction_read_only = on`, so a bug cannot write, and `statement_timeout` so a bad query cannot hold a slot for long;
  * on stage (VIN_STAGE=1) a DSN that does not name port 5434 is refused, as hotswap.connect does for the pointer.

Failure modes, all answered by the same error layer as everything else (app.py):
  * Postgres unreachable or restarting  -> psycopg.OperationalError -> 503 db_unavailable (the app's handler), never a 500 trace;
  * every connection busy for longer than the wait -> PoolBusy -> 503 busy with Retry-After;
  * a connection that died while idle (the server restarted) is detected on checkout or on the first query and replaced ONCE.
"""
from __future__ import annotations

import os
import threading
import time
from collections import deque
from contextlib import contextmanager
from typing import Any, Callable, Iterator, TypeVar

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.pq import TransactionStatus

from . import config

DSN_ENV = "DATABASE_URL_MODELS"
STAGE_PG_PORT = 5434
#: an idle connection older than this is tested with SELECT 1 before it is handed out
_IDLE_TEST_S = 20.0
T = TypeVar("T")


class PoolBusy(Exception):
    """Every connection stayed in use for the whole wait. Rendered as 503 busy."""


class PoolConfigError(Exception):
    """The DSN is missing or points where this process must not connect. The message names the key, never the value."""


def _stage() -> bool:
    return os.environ.get("VIN_STAGE") == "1"


class ReadPool:
    def __init__(self, dsn_env: str = DSN_ENV, *, size: int | None = None, wait_s: float | None = None,
                 require_port: int | None = None, application_name: str = "platform-models-vin"):
        s = config.get()
        self.dsn_env = dsn_env
        self.size = size or s.pool_size
        self.wait_s = wait_s if wait_s is not None else s.pool_wait_s
        self.require_port = require_port if require_port is not None else (STAGE_PG_PORT if _stage() else None)
        self.application_name = application_name
        self._cond = threading.Condition()
        self._idle: deque[tuple[Any, float]] = deque()     # (connection, time it was returned); most recently used on the right
        self._made = 0                                     # connections that exist (idle or in use) plus those being opened
        self.stats = {"connects": 0, "reused": 0, "discarded": 0, "waits": 0, "busy": 0}

    # ------------------------------------------------------------------------------------------------------------ connections
    def _dsn(self) -> str:
        dsn = os.environ.get(self.dsn_env)
        if not dsn:
            raise PoolConfigError(f"{self.dsn_env} is not set (the DSN of role vin_models)")
        if self.require_port is not None:
            got = conninfo_to_dict(dsn).get("port")
            if str(got) != str(self.require_port):
                raise PoolConfigError(f"{self.dsn_env} does not name port {self.require_port}, which this process requires")
        return dsn

    def _open(self):
        dsn = self._dsn()
        conn = psycopg.connect(dsn, autocommit=True, connect_timeout=5, application_name=self.application_name,
                               options="-c default_transaction_read_only=on -c statement_timeout=15000 -c idle_in_transaction_session_timeout=20000")
        self.stats["connects"] += 1
        return conn

    @staticmethod
    def _usable(conn) -> bool:
        try:
            return (not conn.closed) and conn.info.transaction_status == TransactionStatus.IDLE
        except Exception:  # noqa: BLE001
            return False

    def _checkout(self) -> tuple[Any, bool]:
        """(connection, reused). Raises PoolBusy after the wait, OperationalError when a new connection cannot be opened."""
        deadline = time.monotonic() + self.wait_s
        waited = False
        while True:
            candidate, reserve = None, False
            with self._cond:
                if self._idle:
                    candidate = self._idle.pop()
                elif self._made < self.size:
                    self._made += 1
                    reserve = True
                else:
                    if not waited:
                        self.stats["waits"] += 1
                        waited = True
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        self.stats["busy"] += 1
                        raise PoolBusy(f"all {self.size} database connections of the VIN router are in use")
                    self._cond.wait(remaining)
                    continue
            if candidate is not None:
                conn, since = candidate
                ok = self._usable(conn)
                if ok and time.monotonic() - since > _IDLE_TEST_S:
                    try:
                        conn.execute("SELECT 1")          # outside the lock: it is network I/O
                    except Exception:  # noqa: BLE001 - the server went away while this connection sat idle
                        ok = False
                if not ok:
                    with self._cond:
                        self._drop_locked(conn)
                        self._cond.notify()
                    continue
                self.stats["reused"] += 1
                return conn, True
            if reserve:
                try:
                    return self._open(), False
                except BaseException:
                    with self._cond:
                        self._made -= 1
                        self._cond.notify()
                    raise

    def _drop_locked(self, conn) -> None:
        self._made -= 1
        self.stats["discarded"] += 1
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass

    def _checkin(self, conn, healthy: bool) -> None:
        with self._cond:
            if healthy and self._usable(conn):
                self._idle.append((conn, time.monotonic()))
            else:
                self._drop_locked(conn)
            self._cond.notify()

    @contextmanager
    def connection(self) -> Iterator[Any]:
        conn, _ = self._checkout()
        healthy = True
        try:
            yield conn
        except (psycopg.OperationalError, psycopg.InterfaceError):
            healthy = False
            raise
        finally:
            self._checkin(conn, healthy)

    def call(self, fn: Callable[[Any], T]) -> T:
        """fn(connection) with one transparent retry when a REUSED connection turns out to be dead."""
        for attempt in (1, 2):
            conn, reused = self._checkout()
            healthy = True
            try:
                return fn(conn)
            except (psycopg.OperationalError, psycopg.InterfaceError):
                healthy = False
                if attempt == 1 and reused:
                    continue
                raise
            finally:
                self._checkin(conn, healthy)
        raise AssertionError("unreachable")  # pragma: no cover

    def close(self) -> None:
        with self._cond:
            while self._idle:
                conn, _ = self._idle.pop()
                self._drop_locked(conn)

    def snapshot(self) -> dict:
        with self._cond:
            return {"size": self.size, "made": self._made, "idle": len(self._idle), **self.stats}


_POOL: ReadPool | None = None
_LOCK = threading.Lock()


def pool() -> ReadPool:
    """The process-wide pool, created on first use (importing this module opens nothing)."""
    global _POOL
    if _POOL is None:
        with _LOCK:
            if _POOL is None:
                _POOL = ReadPool()
    return _POOL


def set_pool(p: ReadPool | None) -> None:
    """Tests and the stage harness replace the pool."""
    global _POOL
    with _LOCK:
        if _POOL is not None and _POOL is not p:
            _POOL.close()
        _POOL = p
