#!/usr/bin/env bash
# vin-lab web UI
cd "$(dirname "$0")"
exec .venv/bin/python web.py "$@"
