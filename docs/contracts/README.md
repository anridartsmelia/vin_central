# Contracts (P1.5)

Status: DRAFT for the user's review. Written so the frontend and the backend can be built in
parallel against one set of documents, and so each algorithm choice is made once. Decisions
recorded here: D4 (headline max bid is the vinprice champion, the engine figure beside it, one
function), D6 (cookie session as well as Bearer, distinct cookie names per environment), D7 (experts
see dealer names, not staff logins; every read audited), D11 (Georgian terms binding, as a draft),
D13 ("not validated" on deals that rest on the auction target, past-auction lots hidden, data dates
shown).

| File | What it fixes | Built by |
| --- | --- | --- |
| `identity-assertion.md` | the browser session, the ES256 assertion Nest signs for Python (claims, `kid`, rotation, no fallback), the service token | P2.1, P2.2, P2.6 |
| `route-policy.json` | one table of every route: roles, scope, class, compute, audit, CSRF, `as_of` | P2.1 (gateway), P2.9 (menu), P2.6 (Python checks) |
| `access-matrix.md` | the same table in words, the dealer masking, the tightenings and the screens they touch | review; generated section checked against the JSON |
| `error-and-states.md` | one error body, the code catalogue, the page states for 401, 403, 429, 503 busy, 202 pending and warming | P2.2, P2.6, P2.9 |
| `jobs-202.md` | when a request answers 202, the cache key, the 202 body, job status, retries | P2.4, P2.8, P2.1 |
| `answer-contract.md` | one verdict, `snapshot_set_id` and the data date on every number, bid age, `as_of`, freshness, "not validated", one max-bid function | P2.7, P2.8, P3.1, P3.4, P3.6 to P3.8 |
| `openapi/m.yaml` | OpenAPI 3.1 stubs for every `/api/m/*` route | P2.1, P2.6 |
| `schemas/*.schema.json` | JSON Schema (draft 2020-12) for each contracted body; `legacy-vinprice` describes only what the contract reads from the library's own answer | everyone |
| `samples/valid`, `samples/invalid` | payloads the schemas accept and payloads they must reject, listed in `samples/manifest.json` | the checks |
| `check/validate.py`, `check/baseline-map.json` | the verification below | P4.1 reuses it |
| `../../deploy/CONFIG.md` | env key **names** per service and host file; cookie names per environment | P1.6, P0.0 |
| `../ka-terms-binding.md` | the review's 40 Georgian terms and rules made binding | P2.9, P3.1, P3.6 to P3.12 |

## Verifying

Nothing here runs on the laptop. On the host:

```
rsync the tree to ~/platform/scratch/p15/repo   (docs/contracts, docs/ka-terms-binding.md, deploy/CONFIG.md)
~/platform/scratch/venv-contracts/bin/python docs/contracts/check/validate.py \
    --baseline ~/platform/baseline --ka-review ~/platform/scratch/p15-inputs/ka-terms-review.md
```

The venv needs `jsonschema`, `referencing`, `PyYAML` and `openapi-spec-validator`. The check proves,
in nine numbered sections: every schema is a valid schema; every valid sample passes and every
invalid sample fails (plus the rules a schema cannot say: `exp = iat + 60`, headroom arithmetic, the
bid-age rules, what the headline rests on); the route policy is consistent and accounts for all 31
Demand Lab routes; the OpenAPI stubs list exactly the gateway routes; the generated access matrix
equals the policy; no secret value appears in any document; the Georgian terms equal the review
character for character; and the payloads P0.7 captured satisfy `legacy-vinprice` and yield valid
contract blocks when the contract is applied to them. `--emit-matrix` prints the generated access
matrix tables.

## What is not decided here

The numbers the user or the economics owner owns: the bid age limit (proposed 6 hours), the freshness
thresholds (proposed 2 and 7 days), and the figure behind the headline max bid. Each is config, not
code, and the value in use is echoed in every answer. The Georgian wording is a draft until a native
reader signs it off.
