"""Unit tests for the worker side of the queue protocol. Run from apps/scrapers:

    python -m unittest discover -s vinworker/tests -t . -v

No network beyond a fake backend on 127.0.0.1, no browser, no credentials.
"""
