"""The store shim and the side-by-side swap, with a fake `demandlab.api` (no database, no library, no memory).

The real swap against the real pointer and the real store is tests.server.integration (mode hotswap). Here the mechanism is proved on its own:
what `store()` returns before the first build, that the override builds the NEW directory while the old store keeps answering, that the swap is
one assignment (a reader sees the old dict or the new one, never an error and never a half-built dict), that memory refusal and a failed build
leave the old store serving, and the pointer-target checks.
"""
from __future__ import annotations

import functools
import itertools
import threading
import time
import types
import unittest
from pathlib import Path
from unittest import mock

from platform_models.server import hotswap

A = hotswap.ServingTarget(1, "snap-A", Path("/data/derived/A"))
B = hotswap.ServingTarget(2, "snap-B", Path("/data/derived/B"), previous_set_id=1)


def fake_api(build_s=0.0, fail_for=None):
    api = types.SimpleNamespace()
    counter = itertools.count(1)
    api._latest = lambda: Path("/data/derived/NEWEST")      # the library's own rule

    @functools.lru_cache(maxsize=1)
    def store():
        if build_s:
            time.sleep(build_s)
        d = api._latest()
        if fail_for is not None and d == fail_for:
            raise RuntimeError("cells missing")
        return {"derived": d, "n": next(counter), "manifest": {"asof": "2026-10-12"}}

    api.store = store
    return api


class ShimTests(unittest.TestCase):
    def setUp(self):
        hotswap.HOLDER = hotswap.Holder()
        hotswap._ORIG = None
        self._mem = mock.patch.object(hotswap, "mem_available_mb", lambda *a, **k: 100_000)
        self._mem.start()
        self.addCleanup(self._mem.stop)

    def test_store_before_the_first_build_is_not_ready_and_never_builds_itself(self):
        api = fake_api()
        hotswap.install(api)
        with self.assertRaises(hotswap.StoreNotReady):
            api.store()
        with self.assertRaises(hotswap.StoreNotReady):
            api._latest()
        self.assertEqual(api.store.__wrapped__.__name__, "store")    # the library's builder is still reachable for the override build

    def test_install_is_idempotent_and_refuses_an_unexpected_store(self):
        api = fake_api()
        hotswap.install(api)
        first = api.store
        hotswap.install(api)
        self.assertIs(api.store, first)
        odd = types.SimpleNamespace(store=lambda: {}, _latest=lambda: Path("/x"))
        hotswap._ORIG = None
        with self.assertRaises(RuntimeError):
            hotswap.install(odd)

    def test_build_reads_the_target_directory_and_leaves_no_override(self):
        api = fake_api()
        hotswap.install(api)
        store, secs, delta = hotswap._build(A)
        self.assertEqual(store["derived"], A.derived_path)
        self.assertGreaterEqual(secs, 0)
        with self.assertRaises(hotswap.StoreNotReady):
            api._latest()                                          # the thread-local override is gone, and nothing is published yet
        self.assertIsNone(hotswap.HOLDER.store)

    def test_publish_and_swap(self):
        api = fake_api()
        hotswap.install(api)
        with mock.patch.object(hotswap, "_trim", lambda: None):
            hotswap.HOLDER.store = None
            s, secs, d = hotswap._build(A)
            hotswap._publish(A, s, secs, d)
            self.assertIs(api.store(), s)
            self.assertEqual(api._latest(), A.derived_path)
            self.assertEqual((hotswap.HOLDER.generation, hotswap.HOLDER.swaps), (1, 0))
            self.assertTrue(hotswap.swap_to(B))
        self.assertEqual(api.store()["derived"], B.derived_path)
        self.assertEqual(api._latest(), B.derived_path)
        self.assertEqual((hotswap.HOLDER.generation, hotswap.HOLDER.swaps, hotswap.HOLDER.target.set_id), (2, 1, 2))
        self.assertFalse(hotswap.HOLDER.swapping)

    def test_the_same_target_is_a_no_op(self):
        api = fake_api()
        hotswap.install(api)
        s, secs, d = hotswap._build(A)
        hotswap._publish(A, s, secs, d)
        self.assertTrue(hotswap.swap_to(A))
        self.assertEqual(hotswap.HOLDER.generation, 1)

    def test_memory_refusal_keeps_the_old_store(self):
        api = fake_api()
        hotswap.install(api)
        s, secs, d = hotswap._build(A)
        hotswap._publish(A, s, secs, d)
        with mock.patch.object(hotswap, "mem_available_mb", lambda *a, **k: 100):
            self.assertFalse(hotswap.swap_to(B))
        self.assertIs(api.store(), s)
        self.assertEqual(hotswap.HOLDER.refused, "memory_low")
        self.assertEqual(hotswap.HOLDER.target.set_id, 1)

    def test_a_failed_build_keeps_the_old_store(self):
        api = fake_api(fail_for=B.derived_path)
        hotswap.install(api)
        s, secs, d = hotswap._build(A)
        hotswap._publish(A, s, secs, d)
        self.assertFalse(hotswap.swap_to(B))
        self.assertIs(api.store(), s)
        self.assertEqual(hotswap.HOLDER.last_error, "swap_failed")
        self.assertFalse(hotswap.HOLDER.swapping)

    def test_readers_never_fail_and_never_see_a_half_built_store_during_a_swap(self):
        api = fake_api(build_s=0.4)
        hotswap.install(api)
        s, secs, d = hotswap._build(A)
        hotswap._publish(A, s, secs, d)
        seen, errors, stop = set(), [], threading.Event()

        def reader():
            while not stop.is_set():
                try:
                    st = api.store()
                    seen.add((st["derived"], st["n"]))
                except Exception as e:  # noqa: BLE001
                    errors.append(repr(e))

        ts = [threading.Thread(target=reader) for _ in range(6)]
        for t in ts:
            t.start()
        time.sleep(0.1)
        with mock.patch.object(hotswap, "_trim", lambda: None):
            self.assertTrue(hotswap.swap_to(B))
        time.sleep(0.1)
        stop.set()
        for t in ts:
            t.join()
        self.assertEqual(errors, [])
        self.assertEqual({d for d, _ in seen}, {A.derived_path, B.derived_path})
        self.assertEqual(len(seen), 2, "exactly two stores existed: the old one and the new one")

    def test_memory_needed_uses_the_measured_store_once_known(self):
        hotswap.HOLDER.rss_delta_mb = 8000.0
        self.assertEqual(hotswap.memory_needed_mb(), 8000 + 12288 + 2048)
        hotswap.HOLDER.rss_delta_mb = None
        self.assertEqual(hotswap.memory_needed_mb(), 9000 + 12288 + 2048)


class TargetTests(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        (self.root / "derived" / "D" / "backtest").mkdir(parents=True)

    def read(self, serving):
        from platform_models.registry import db
        with mock.patch.object(db, "read_serving", lambda conn: serving):
            return hotswap.read_target(object(), self.root)

    def serving(self, rel):
        return {"snapshot_set_id": 3, "previous_snapshot_set_id": 2, "derived": {"rel_path": rel, "label": "D"}}

    def test_ok(self):
        (self.root / "derived" / "D" / "backtest" / "cells_market.parquet").write_bytes(b"x")
        t = self.read(self.serving("derived/D"))
        self.assertEqual((t.set_id, t.derived_label, t.previous_set_id, t.derived_path), (3, "D", 2, self.root / "derived" / "D"))

    def test_refusals(self):
        def code(serving):
            with self.assertRaises(hotswap.TargetError) as cm:
                self.read(serving)
            return cm.exception.code
        self.assertEqual(code(None), "pointer_missing")
        self.assertEqual(code({"snapshot_set_id": 3, "derived": None}), "pointer_incomplete")
        self.assertEqual(code(self.serving("derived/D")), "derived_not_ready")          # no cells_market.parquet yet
        self.assertEqual(code(self.serving("derived/../../etc")), "path_outside_data_root")
        self.assertEqual(code(self.serving("/etc")), "path_outside_data_root")           # an absolute rel_path joins to itself and is outside


if __name__ == "__main__":
    unittest.main()
