"""Is the number resting on a target that has a valid test? ("not validated", D13; docs/contracts/answer-contract.md section 6)

Read from fields the library already returns in `targets.<t>` of every price answer, so nothing is typed by hand and the flag clears by itself the day a valid test
exists. This is `derive_validation` of docs/contracts/check/validate.py (the contract's reference), and tests/vin compares the two on the captured baseline payloads.

    the target did not answer, or has no `backtest`            not_tested     (reason_code not_tested)
    no `champion`                                              no_champion
    `backtest.provisional` is set                              no_valid_split (n_splits is 0: the splits counted in `backtest.splits` are not valid ones)
    a minimum number of truth rows                             reserved: the library defines none, so `too_few_truth_rows` is never emitted here
    otherwise                                                  validated

`status` is `validated` only if every target in `rests_on` is; `not_tested` when every unvalidated target has no test at all; `not_validated` otherwise.

What each number rests on (answer-contract.md section 6): the headline max bid and the verdict rest on the resale champion only (`HEADLINE`); the deal inside `prices`
(expected profit, chance of profit, expected auction price) rests on resale AND auction (`DEAL`).
"""
from __future__ import annotations

HEADLINE = ("resale",)
DEAL = ("resale", "auction")


def derive(targets: dict | None, rests_on: tuple[str, ...] | list[str]) -> dict:
    bad: list[dict] = []
    targets = targets or {}
    for t in rests_on:
        x = targets.get(t) or {}
        bt = x.get("backtest")
        if not x.get("ok") or bt is None:
            bad.append({"target": t, "reason_code": "not_tested"})
        elif not x.get("champion"):
            bad.append({"target": t, "reason_code": "no_champion", "n_truth": bt.get("rows"), "n_splits": bt.get("splits")})
        elif bt.get("provisional"):
            bad.append({"target": t, "reason_code": "no_valid_split", "n_truth": bt.get("rows"), "n_splits": 0})
    if not bad:
        status = "validated"
    elif all(r["reason_code"] == "not_tested" for r in bad):
        status = "not_tested"
    else:
        status = "not_validated"
    return {"status": status, "rests_on": list(rests_on), "unvalidated": bad}
