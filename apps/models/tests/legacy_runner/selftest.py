#!/usr/bin/env python3
"""Self-test of the legacy runner's parser and judge, on canned printer output (plain asserts, no demand-lab import).

Run on the host:  ~/platform/venv-models/bin/python selftest.py
Each sample is the shape of one printer found in the demand-lab and VIN Oracle test files (see run_legacy_tests.py).
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run_legacy_tests import judge, parse_output, expected_tests  # noqa: E402

STYLE_N_OF_M = """ok    test_a
ok    test_b
28/28 passed
"""
STYLE_FAILURES_PAREN = """  ok    test_a
  ok    test_b

0 failure(s)
"""
STYLE_FAILURES_WORD = """ok  test_a
ok  test_b
0 failures
"""
STYLE_FAILED = """ok   test_a
ok   test_b

0 failed
"""
STYLE_NO_SUMMARY = """ok test_a
ok test_b
"""
FAILING_N_OF_M = """ok    test_a
FAIL  test_b: AssertionError: {'cars': 14815}
1/2 passed
"""
FAILING_PAREN = """  ok    test_a
  FAIL  test_b: KeyError: 'x'

1 failure(s)
"""


def test_parse_styles():
    for s in (STYLE_N_OF_M, STYLE_FAILURES_PAREN, STYLE_FAILURES_WORD, STYLE_FAILED, STYLE_NO_SUMMARY):
        p = parse_output(s)
        assert p["ok"] == ["test_a", "test_b"], p
        assert p["fail"] == [], p
    assert parse_output(STYLE_N_OF_M)["summary"] == {"kind": "passed_of", "passed": 28, "total": 28, "failed": 0}
    assert parse_output(STYLE_FAILURES_PAREN)["summary"]["failed"] == 0
    assert parse_output(STYLE_FAILURES_WORD)["summary"]["failed"] == 0
    assert parse_output(STYLE_FAILED)["summary"]["failed"] == 0
    assert parse_output(STYLE_NO_SUMMARY)["summary"] is None


def test_parse_failures():
    p = parse_output(FAILING_N_OF_M)
    assert p["ok"] == ["test_a"] and p["fail"] == ["test_b"] and p["summary"]["failed"] == 1, p
    p = parse_output(FAILING_PAREN)
    assert p["fail"] == ["test_b"] and p["summary"]["failed"] == 1, p


def test_judge_green_and_red():
    exp = ["test_a", "test_b"]
    assert judge(exp, parse_output(STYLE_N_OF_M), 0, False)[0] == "ok"
    assert judge(exp, parse_output(STYLE_NO_SUMMARY), 0, False)[0] == "ok"
    assert judge(exp, parse_output(FAILING_N_OF_M), 1, False)[0] == "fail"
    assert judge(exp, parse_output(FAILING_PAREN), 1, False)[0] == "fail"
    # a printer that says 0 failures but the process exited non-zero is still a failure
    assert judge(exp, parse_output(STYLE_FAILED), 1, False)[0] == "fail"
    # a crash half way: one ok line, exit 1, no summary
    assert judge(exp, parse_output("ok test_a\nTraceback ...\n"), 1, False)[0] == "fail"
    # exit 0 and no failure, but a test never printed: incomplete, not green
    assert judge(exp, parse_output("ok test_a\n0 failure(s)\n"), 0, False)[0] == "incomplete"
    assert judge(exp, parse_output(""), 0, True)[0] == "timeout"


def test_expected_tests_from_source():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "test_x.py"
        f.write_text("def helper():\n    pass\n\ndef test_one():\n    def test_nested():\n        pass\n\nclass T:\n    def test_m(self):\n        pass\n\ndef test_two():\n    pass\n")
        assert expected_tests(f) == ["test_one", "test_two"]


if __name__ == "__main__":
    n = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", name)
    print(f"{n}/{n} passed")
