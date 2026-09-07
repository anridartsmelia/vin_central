#!/usr/bin/env bash
# vin-lab launcher — uses the sandbox venv, passes everything through.
cd "$(dirname "$0")"
exec .venv/bin/python cli.py "$@"
