"""The warm job's child process: load, or fit, the champion fits of the library and say what it did, one JSON line at a time.

    python -m platform_models.worker.warm [--allow-fit] [--no-touch]

Run by the batch worker (batch.py, kind `vinprice.warm`) as a child so the memory of a fit goes back to the system when it ends. It holds NO database credential
(the worker keeps that): it imports the library after the startup assert and walks the fits (fits.load). Output, all on stdout:

    {"ev":"progress","fraction":0.4,"step":"resale.gbm"}      as it goes
    {"ev":"result", ...FitReport.brief()..., "entries":[...]}  once, last

Exit code 0 when every fit is available (loaded or fitted), 3 when one is missing or failed, 78 when the arrangement is not the staged one.
Without --allow-fit it never fits (a dry check: "are the fits there?").
"""
from __future__ import annotations

import json
import os
import sys


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    allow_fit = "--allow-fit" in argv
    touch = "--no-touch" not in argv
    from platform_models import startup_assert
    startup_assert.enforce()
    from . import common, fits
    common.prepare_environment(os.environ.get("VIN_PLATFORM_ROLE") or "batch", os.environ)

    def progress(fraction: float, step: str) -> None:
        print(json.dumps({"ev": "progress", "fraction": round(fraction, 4), "step": step}), flush=True)

    rep = fits.load(allow_fit=allow_fit, progress=progress, touch=touch)
    out = rep.brief()
    out["entries"] = rep.entries
    out["ev"] = "result"
    print(json.dumps(out, default=str), flush=True)
    return 0 if rep.ok else 3


if __name__ == "__main__":
    sys.exit(main())
