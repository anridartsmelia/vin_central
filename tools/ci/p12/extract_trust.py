"""tools/ci/p12/extract_trust.py (P1.2) - reads the Python trust lists WITHOUT importing the code under test.

    extract_trust.py ORACLE_RESOLVE_PY LAB_ESTIMATE_PY OUT_JSON

Parses the two source files with `ast` and writes {oracle_trust, oracle_default, lab_trust, lab_default}. Nothing is executed or
imported from them (the Oracle imports the Lab, the Lab imports numpy/pandas...). Runs on the host, with any python 3."""
import ast
import json
import sys


def literal(path, name):
    tree = ast.parse(open(path, encoding="utf-8").read(), filename=path)
    for node in tree.body:
        target = None
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            target, value = node.target.id, node.value
        elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            target, value = node.targets[0].id, node.value
        if target == name and value is not None:
            return ast.literal_eval(value)
    raise SystemExit(f"{name} not found in {path}")


def main():
    oracle, lab, out = sys.argv[1:4]
    doc = {
        "oracle_trust": literal(oracle, "TRUST"),
        "oracle_default": literal(oracle, "DEFAULT_ORDER"),
        "lab_trust": literal(lab, "TRUST"),
        "lab_default": literal(lab, "_DEFAULT_ORDER"),
    }
    with open(out, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=1, sort_keys=True)
    print(f"extract_trust: oracle {len(doc['oracle_trust'])} fields, lab {len(doc['lab_trust'])} fields -> {out}")


main()
