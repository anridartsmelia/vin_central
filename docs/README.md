# Documentation index

Start with the root [README](../README.md). Labels such as `P2.4` or `P6.1` that remain in tools, tests and some docs
are step numbers of the platform plan: [architecture/PLATFORM-UNIFIED.md](architecture/PLATFORM-UNIFIED.md), section 9
lists every step and section 14 who owns what.

## Architecture

| Document | What it covers |
| --- | --- |
| [architecture/PLATFORM-UNIFIED.md](architecture/PLATFORM-UNIFIED.md) | The target architecture and build plan: one web app, one Nest API, one Python app; trust model, data, deployment, phases, risks, open decisions |
| [architecture/PLATFORM.md](architecture/PLATFORM.md) | The original API and data model: VIN as the join key, per-source tables, provenance, source trust |
| [architecture/AI_ARCHITECTURE.md](architecture/AI_ARCHITECTURE.md) | The AI assessment: guarantee eligibility and damage from photos, prompts, cost, the feedback loop |
| [architecture/APIAUCTIONS_INTEGRATION.md](architecture/APIAUCTIONS_INTEGRATION.md) | The API Auctions integration |

## Contracts between the apps

[contracts/README.md](contracts/README.md) explains the set. In short:

| Document | What it fixes |
| --- | --- |
| [contracts/identity-assertion.md](contracts/identity-assertion.md) | How the backend tells the Python app who is asking (ES256-signed header) and the service tokens |
| [contracts/access-matrix.md](contracts/access-matrix.md), [contracts/route-policy.json](contracts/route-policy.json) | Which role may call which route; the backend's audit rules and the web app's menu are checked against it |
| [contracts/answer-contract.md](contracts/answer-contract.md) | The shape of a VIN answer: prices, max-bid, verdict |
| [contracts/jobs-202.md](contracts/jobs-202.md) | Long work: `202 pending`, job ids, polling |
| [contracts/error-and-states.md](contracts/error-and-states.md) | Error bodies and the states the web app shows |
| [contracts/vin-report.md](contracts/vin-report.md) | The VIN report |
| `contracts/openapi`, `contracts/schemas`, `contracts/samples`, `contracts/check` | Machine-readable versions and the checks that validate them |

## Data

| Document | What it covers |
| --- | --- |
| [data-dictionary.md](data-dictionary.md) | Every table, view and column of the platform database, with a PII class for each column |
| [data-quality-report.md](data-quality-report.md) | What is wrong or odd in the core tables, measured |
| [ka-terms-binding.md](ka-terms-binding.md) | The Georgian terms the apps must use |

## Running and operating

| Document | What it covers |
| --- | --- |
| [../deploy/DEVOPS.md](../deploy/DEVOPS.md) | Deployment specification for DevOps: what to provision, every key, the deploy sequence |
| [../deploy/CONFIG.md](../deploy/CONFIG.md), [../deploy/services.yaml](../deploy/services.yaml) | Every configuration key (names only) and every process |
| [../deploy/DEPLOY.md](../deploy/DEPLOY.md), [../deploy/k8s/README.md](../deploy/k8s/README.md) | Docker Compose and Kubernetes |
| [../deploy/demo/README.md](../deploy/demo/README.md) | The demo instance: start, stop, go live, roll back |
| [demo/OPEN-THE-DEMO.md](demo/OPEN-THE-DEMO.md) | For a colleague: how to open the demo |
| [dealers-demo.md](dealers-demo.md) | A five-minute walk through the dealer pages |
| [runbooks/pg-hardening.md](runbooks/pg-hardening.md) | Hardening the live Postgres cluster (rehearsed, not yet applied) |
| [devops-owned-files.md](devops-owned-files.md) | Which files are DevOps's and how the check works |
| [ux/UX-REFACTOR.md](ux/UX-REFACTOR.md) | The design rules of the unified web app |

## Inside the apps

Each backend module with more to say has its own README next to the code: `apps/backend/src/{assistant,audit,auth,gateway,health,ops,platform-db,scheduler,workers}/README.md`.
On the Python side: `apps/models/platform_models/{registry,worker,server/vin}/README.md`. The scrapers:
`apps/scrapers/README.md` and `apps/scrapers/vinworker/CAPABILITIES.md`. The web app: `apps/frontend-next/README.md`.
