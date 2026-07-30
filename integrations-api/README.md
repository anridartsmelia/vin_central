# integrations-api

A NestJS API that wraps external auction data providers behind a clean, internal
REST surface. First integration: **API Auctions** (apiauctions.io).

## Setup

```bash
cd integrations-api
npm install
cp .env.example .env
# edit .env and set APIAUCTIONS_API_TOKEN
```

## Run

```bash
npm run start:dev      # watch mode
# or
npm run build && npm run start:prod
```

Listens on `PORT` (default 3000). Global prefix: `/api`.

## Endpoints

### `GET /api/integrations/apiauctions/car-vin`
Look up a vehicle + trading history by VIN.

Query params:
| param | required | default | notes |
|---|---|---|---|
| `vin` | yes | — | 6–17 alphanumeric chars |
| `only_with_color` | no | `0` | `0` or `1` (upstream flag) |

Example:
```bash
curl "http://localhost:3000/api/integrations/apiauctions/car-vin?vin=1HGCM82633A123456&only_with_color=0"
```

Under the hood this calls:
```
POST {APIAUCTIONS_BASE_URL}/api/v1/get-car-vin?api_token=***&vin_number=<vin>&only_with_color=<0|1>
```
The `api_token` is injected server-side from `.env` and never exposed to callers.

### `GET /api/integrations/nhtsa/decode-vin`
Decode a VIN via NHTSA's free **vPIC** service (no API key required).

Query params:
| param | required | notes |
|---|---|---|
| `vin` | yes | 5–17 chars, alphanumeric (`*` allowed for partial VINs) |
| `modelyear` | no | improves decode accuracy when the year is ambiguous |

Example:
```bash
curl "http://localhost:3000/api/integrations/nhtsa/decode-vin?vin=1N4AL3AP8EN388880&modelyear=2014"
```

Returns `{ vin, errorCode, errorText, count, message, result }` where `result` is
the flat vPIC field set (Make, Model, ModelYear, BodyClass, DisplacementL, plant,
airbags, GVWR, …). `errorCode: "0"` means a clean decode. Calls
`GET {NHTSA_BASE_URL}/DecodeVinValues/{vin}?format=json`.

### Error mapping
Upstream statuses are propagated with a structured body:
- `401` — token missing/invalid
- `402` — no active paid plan on the API Auctions account
- `422` — bad parameters
- `502` — API Auctions unreachable (network/timeout)

## Structure
```
src/
  main.ts                     # bootstrap, global prefix + validation
  app.module.ts               # root module, loads .env
  integrations/
    apiauctions/
      apiauctions.module.ts   # HttpModule + provider wiring
      apiauctions.service.ts  # outbound call + error mapping
      apiauctions.controller.ts
      dto/get-car-by-vin.dto.ts
    nhtsa/                    # free vPIC VIN decoder (no key)
      nhtsa.module.ts
      nhtsa.service.ts
      nhtsa.controller.ts
      dto/decode-vin.dto.ts
```
Add new providers as sibling folders under `src/integrations/`.
