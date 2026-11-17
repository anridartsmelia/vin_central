"""The GPU worker: claims queue 'gpu' with the capability `gpu` (role vin_batch, which ops.queue_grant lets advertise it) and runs ONE neural or foundation job at a time.

    python -m platform_models.worker.runner gpu        (VIN_PLATFORM_ROLE=gpu, DATABASE_URL_BATCH; nice 10, cores 8-39, the GPU is the host's RTX 4000 Ada)

Kinds (only a superadmin starts them, from the Ops screen; the Python API's own database role cannot enqueue to this queue):

    gpu.train            `python -m demandlab.train`: neural architectures per origin, checkpoints under the data root's checkpoints/ (resumable with `resume`)
    gpu.backtest_ai      `python -m demandlab.backtest --ai`: the Tier 5 approaches scored on a derived directory that is not the serving one
    gpu.vinprice_ai      `python -m demandlab.vinprice.backtest --ai`: the price-by-VIN neural and foundation approaches (refused on the serving set unless acknowledged)

This version verifies the queue, the capability, the lease and the drain with the test kinds below; the real kinds are implemented but NOT run (the plan: no training
during the build; one job at a time on the GPU host under the watchdog, which may SIGSTOP a gpu process at 85 C). The test kinds exist only with PLATFORM_TEST_KINDS=1 on stage.
"""
from __future__ import annotations

import re

from . import batch, common
from .child import run_child
from .runner import JobCtx, JobFailed, Spec

NAME = re.compile(r"^[a-z0-9_]{1,40}$")
GPU_TIMEOUT_S = 12 * 3600.0


def _list(params: dict, key: str) -> list[str] | None:
    v = params.get(key)
    if v is None:
        return None
    if not isinstance(v, list) or not v or not all(isinstance(a, str) and NAME.match(a) for a in v):
        raise batch._invalid(f"params.{key} must be a list of names ([a-z0-9_])")
    return v


def gpu_train(ctx: JobCtx, payload: dict) -> dict:
    params = payload.get("params", payload) if isinstance(payload, dict) else {}
    batch._only(params, {"derived", "grain", "approaches", "min_sales", "resume"}, "gpu.train")
    d = batch.derived_dir(ctx.worker, params.get("derived"))
    grain = params.get("grain", "segment")
    if grain not in ("market", "segment", "unit"):
        raise batch._invalid("params.grain must be market, segment or unit")
    argv = batch._py("demandlab.train", "--derived", str(d), "--grain", grain)
    ap = _list(params, "approaches")
    if ap:
        argv += ["--approaches", ",".join(ap)]
    if params.get("min_sales") is not None:
        ms = params["min_sales"]
        if not isinstance(ms, (int, float)) or isinstance(ms, bool) or not 0 <= ms <= 10000:
            raise batch._invalid("params.min_sales must be a number from 0 to 10000")
        argv += ["--min-sales", str(ms)]
    if params.get("resume") is True:
        argv.append("--resume")
    ctx.progress(None, "training")
    res = run_child(ctx, argv, timeout_s=common.env_float("GPU_TIMEOUT_S", GPU_TIMEOUT_S))
    if res.returncode != 0:
        raise JobFailed("fit_failed", f"training exited with {res.returncode}: {batch._tail(res)}", retry=False)
    return {"grain": grain, "seconds": res.seconds, "tail": res.tail[-6:]}


def gpu_backtest_ai(ctx: JobCtx, payload: dict) -> dict:
    params = payload.get("params", payload) if isinstance(payload, dict) else {}
    batch._only(params, {"derived", "grain", "approaches", "since", "tag_suffix"}, "gpu.backtest_ai")
    d = batch.derived_dir(ctx.worker, params.get("derived"))
    grain = params.get("grain", "segment")
    if grain not in ("market", "segment", "unit"):
        raise batch._invalid("params.grain must be market, segment or unit")
    argv = batch._py("demandlab.backtest", "--derived", str(d), "--grain", grain, "--ai")
    ap = _list(params, "approaches")
    if ap:
        argv += ["--approaches", ",".join(ap)]
    if params.get("since") is not None:
        if not isinstance(params["since"], str) or not batch.DATE.match(params["since"]):
            raise batch._invalid("params.since must be a date, YYYY-MM-DD")
        argv += ["--since", params["since"]]
    if params.get("tag_suffix"):
        if not isinstance(params["tag_suffix"], str) or not NAME.match(params["tag_suffix"]):
            raise batch._invalid("params.tag_suffix must be [a-z0-9_]")
        argv += ["--tag-suffix", params["tag_suffix"]]
    ctx.progress(None, "scoring")
    res = run_child(ctx, argv, timeout_s=common.env_float("GPU_TIMEOUT_S", GPU_TIMEOUT_S))
    if res.returncode != 0:
        raise JobFailed("fit_failed", f"the AI backtest exited with {res.returncode}: {batch._tail(res)}", retry=False)
    return {"grain": grain, "seconds": res.seconds, "tail": res.tail[-6:]}


def gpu_vinprice_ai(ctx: JobCtx, payload: dict) -> dict:
    params = payload.get("params", payload) if isinstance(payload, dict) else {}
    batch._only(params, {"target", "approaches", "acknowledge_serving_write"}, "gpu.vinprice_ai")
    if params.get("acknowledge_serving_write") is not True:
        raise batch._invalid("gpu.vinprice_ai writes into the newest central snapshot's results directory; pass acknowledge_serving_write: true only where that is intended")
    target = params.get("target", "all")
    if target not in ("all", "resale", "new", "auction"):
        raise batch._invalid("params.target must be all, resale, new or auction")
    argv = batch._py("demandlab.vinprice.backtest", "--target", target, "--ai")
    ap = _list(params, "approaches")
    if ap:
        argv += ["--approaches", ",".join(ap)]
    ctx.progress(None, "scoring")
    res = run_child(ctx, argv, timeout_s=common.env_float("GPU_TIMEOUT_S", GPU_TIMEOUT_S))
    if res.returncode != 0:
        raise JobFailed("fit_failed", f"the vinprice AI backtest exited with {res.returncode}: {batch._tail(res)}", retry=False)
    return {"target": target, "seconds": res.seconds, "tail": res.tail[-6:]}


def handlers(env) -> dict:
    h = {"gpu.train": gpu_train, "gpu.backtest_ai": gpu_backtest_ai, "gpu.vinprice_ai": gpu_vinprice_ai}
    if env.get("PLATFORM_TEST_KINDS") == "1" and env.get("VIN_STAGE") == "1":
        h.update({"test.gpu_sleep": batch.test_sleep, "test.gpu_child": batch.test_child})
    return h


def make_spec(env) -> Spec:
    return Spec(role="gpu", queues=["gpu"], capabilities=["gpu"], handlers=handlers(env), lease_s=common.env_int("WORKER_LEASE_S", 900, env),
                heartbeat_s=common.env_float("WORKER_HEARTBEAT_S", 60.0, env), drain_s=common.env_float("WORKER_DRAIN_S", 300.0, env),
                idle_s=common.env_float("WORKER_IDLE_S", 2.0, env), run_rows=True, version=env.get("PLATFORM_VERSION"))
