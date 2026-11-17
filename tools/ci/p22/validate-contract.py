#!/usr/bin/env python3
"""Validate answers captured through the door against the JSON Schemas of docs/contracts/schemas (P2.2 integration). HOST ONLY (venv-models: jsonschema + referencing).

    validate-contract.py SCHEMAS_DIR  schema-file=captured.json  [schema-file=captured.json ...]

Exit 0 when every capture is valid. A capture that does not exist is skipped with a note (the test that produces it says so itself), not counted as valid.
"""
import json
import sys
from pathlib import Path

import jsonschema
from referencing import Registry, Resource


def main(argv):
    schemas = Path(argv[1])
    resources = []
    for f in schemas.glob("*.schema.json"):
        doc = json.loads(f.read_text())
        resources.append((doc["$id"], Resource.from_contents(doc)))
    registry = Registry().with_resources(resources)
    bad = 0
    for pair in argv[2:]:
        name, _, cap = pair.partition("=")
        p = Path(cap)
        if not p.exists():
            print(f"skip: {cap} was not captured in this run")
            continue
        schema = json.loads((schemas / name).read_text())
        v = jsonschema.Draft202012Validator(schema, registry=registry)
        errs = [f"{'/'.join(map(str, e.path))}: {e.message}"[:200] for e in v.iter_errors(json.loads(p.read_text()))]
        if errs:
            bad += 1
            print(f"FAIL: {p.name} against {name}:")
            for e in errs[:8]:
                print(f"      {e}")
        else:
            print(f"ok:   {p.name} is valid against {name}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
