#!/usr/bin/env python3
"""Choose the 100 baseline VINs, deterministically. Runs ON THE HOST (reads the frozen vin-central snapshot).

    PYTHONDONTWRITEBYTECODE=1 ~/vin-demand-lab/backend/.venv/bin/python select_vins.py SNAPSHOT_DIR > vins100.txt

97 real VINs: the 7 sample VINs the price-by-VIN page offers, then the VINs whose sha1(seed + vin) sorts first, among
the VINs of the snapshot with 17 characters and a model year from 1990. Plus 3 deliberate edge cases: a well-formed
VIN that is not in vin-central, a malformed string, and the lower-case form of a real VIN (the lookup must normalise).
The file is committed, so the set never changes silently; the 600-VIN set is a superset chosen the same way.
"""
import hashlib
import sys
from pathlib import Path

import pandas as pd

SEED = "p0.7-baseline-v1"
SAMPLES = ["4T1BF1FK2EU336816", "5NPD74LF2JH356068", "1FA6P0H75G5105465", "4S4BSAAC5J3238438",
           "3VWC57BU3MM079574", "5XXGT4L34JG191666", "1G1ZD5ST8RF219646"]
N_REAL = 97


def main(snap: str) -> int:
    v = pd.read_parquet(Path(snap) / "vehicles.parquet", columns=["vin", "year"])
    v["vin"] = v["vin"].astype(str).str.strip().str.upper()
    v = v[(v["vin"].str.len() == 17) & (v["year"] >= 1990)].drop_duplicates("vin")
    have = set(v["vin"])
    vins = [s for s in SAMPLES if s in have]
    rest = sorted((x for x in v["vin"] if x not in vins),
                  key=lambda x: hashlib.sha1((SEED + x).encode()).hexdigest())
    vins += rest[: N_REAL - len(vins)]
    unknown = "1M8GDM9AXKP042788"
    assert unknown not in have, "pick another unknown VIN"
    print(f"# P0.7 baseline VINs, snapshot {Path(snap).name}, seed {SEED}; {len(vins)} real + 3 edge cases")
    for x in vins:
        print(x)
    print("# edge cases follow: unknown well-formed VIN, malformed string, lower-case real VIN")
    print(unknown)
    print("NOTAVIN-123")
    print(vins[7].lower())
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
