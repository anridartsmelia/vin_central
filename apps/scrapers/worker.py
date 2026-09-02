"""Back-compat shim — the worker is now the `vinworker` application.

`python worker.py [--once]` still works (old Docker CMD / operator muscle
memory), but new invocations should use the CLI:

    vinworker start [--workers N] [--once] [--schedule "src=min,…"]
"""
import sys

from vinworker.cli import main

if __name__ == "__main__":
    argv = ["start"] + [a for a in sys.argv[1:] if a == "--once"]
    sys.exit(main(argv))
