# API Auctions Integration — `get-car-vin`

Integration of the **API Auctions** (apiauctions.io) VIN-history endpoint into the
`integrations-api` NestJS service.

- **Status:** ✅ Live and verified end-to-end
- **Integrated endpoint:** `POST /api/v1/get-car-vin`
- **Our surface:** `GET /api/integrations/apiauctions/car-vin`
- **Verified with VIN:** `1N4AL3AP8EN388880` (2014 Nissan Altima) → HTTP 200 with full record

---

## 1. Integration pipeline

```
                 GET /api/integrations/apiauctions/car-vin?vin=…&only_with_color=0
  ┌────────┐  ────────────────────────────────────────────────────►  ┌───────────────────────┐
  │ Client │                                                          │ ApiAuctionsController │
  └────────┘  ◄────────────────────────────────────────────────────  └───────────┬───────────┘
       ▲                       clean JSON (200) / mapped error                     │ validated GetCarByVinDto
       │                                                                           ▼
       │                                                              ┌───────────────────────┐
       │                                                              │  ApiAuctionsService   │
       │                                                              └───────┬───────────┬───┘
       │                              reads APIAUCTIONS_API_TOKEN + BASE_URL  │           │
       │                                                                      ▼           │ POST /api/v1/get-car-vin
       │                                                        ┌──────────────────────┐  │  ?api_token=***&vin_number=…
       │                                                        │  .env / ConfigService│  │  &only_with_color=…
       │                                                        └──────────────────────┘  ▼
       │                                                                        ┌────────────────────┐
       └────────────────────────────────────────────────────────────────────  │   apiauctions.io   │
                        200 JSON  ·  401/402/422  ·  (no response → 502)        └────────────────────┘
```

### Request flow, step by step
1. **Client** calls our clean endpoint with just a `vin` (and optional `only_with_color`).
2. **`ApiAuctionsController`** binds the query to `GetCarByVinDto`; the global
   `ValidationPipe` rejects bad input (`400`) before any outbound call.
3. **`ApiAuctionsService`** reads `APIAUCTIONS_API_TOKEN` and `APIAUCTIONS_BASE_URL`
   from `.env` (via `ConfigService`) — the token is **never** accepted from or
   exposed to the caller.
4. The service issues `POST {base}/api/v1/get-car-vin` with the token, `vin_number`,
   and `only_with_color` passed as **query parameters** (the body is empty — this is
   how the upstream expects it).
5. On success it returns the upstream JSON unchanged. On failure it maps the error
   (see §5).

### Key design decisions
| Decision | Why |
|---|---|
| Token injected server-side from `.env` | Callers never see or supply the API Auctions token. |
| Params sent as query string, empty body | Matches upstream contract (`?api_token=&vin_number=&only_with_color=`). |
| Upstream status codes propagated | Callers distinguish auth (401) vs. billing (402) vs. bad input (422). |
| `502` on no-response | Distinguishes "provider down" from "provider said no". |
| `vin` re-mapped to `vin_number` | Clean external name; upstream naming hidden. |

---

## 2. Our endpoint

```
GET /api/integrations/apiauctions/car-vin
```

| Query param | Required | Default | Rules |
|---|---|---|---|
| `vin` | yes | — | 6–17 chars, alphanumeric |
| `only_with_color` | no | `0` | `0` or `1` |

Example:
```bash
curl "http://localhost:3000/api/integrations/apiauctions/car-vin?vin=1N4AL3AP8EN388880&only_with_color=0"
```

Upstream call performed:
```
POST https://apiauctions.io/api/v1/get-car-vin?api_token=***&vin_number=1N4AL3AP8EN388880&only_with_color=0
```

---

## 3. Configuration (`.env`)

| Variable | Example | Notes |
|---|---|---|
| `PORT` | `3000` | Port this service listens on |
| `APIAUCTIONS_BASE_URL` | `https://apiauctions.io` | Trailing slashes trimmed automatically |
| `APIAUCTIONS_API_TOKEN` | `••••••` | Required; server-side only |

---

## 4. Full response data breakdown

The response is `{ result: [...], api_request_left: <number> }`. `result` is an array
of vehicle records (usually one per VIN, more if the VIN appears in multiple lots).

### Top level
| Field | Type | Description |
|---|---|---|
| `result` | array | Vehicle records matching the VIN |
| `api_request_left` | integer | Requests remaining on the token/plan (e.g. `927778`) |

### Vehicle record — identity & classification
| Field | Type | Example | Notes |
|---|---|---|---|
| `id` | integer | `514684529` | Internal lot record id (`all_lots_id`) |
| `auction_name` | string | `IAAI` | Source auction: `IAAI`, `COPART`, `COPART FINLAND`, … |
| `vin` | string | `1N4AL3AP8EN388880` | Vehicle VIN |
| `lot_number` | integer | `45667622` | Source-auction lot/stock number |
| `year` | integer | `2014` | |
| `make` | string | `NISSAN` | |
| `model` | string | `ALTIMA` | |
| `series` | string | `2.5 S` | Trim/series |
| `vehicle_type` | string | `AUTOMOBILE` | |
| `body_style` | string \| null | `Sedan` | Often null on Copart, present on IAAI |

### Vehicle record — condition & specs
| Field | Type | Example | Notes |
|---|---|---|---|
| `color` | string | `Silver` | |
| `odometer` | integer | `1` | Miles; `0`/`1` often means not-actual/exempt |
| `primary_damage` | string | `Normal Wear & Tear` | |
| `secondary_damage` | string \| null | `Flood` | |
| `highlights` | string | `Stationary` | Start/run status note |
| `car_keys` | string | `no` | `yes` / `no` |
| `doc_type` | string | `Clear (Florida)` | Title/sale-doc type |
| `drive` | string | `Front Wheel Drive` | |
| `transmission` | string \| null | `Automatic` | |
| `engine_type` | string | `2.5L I-4 DOHC, VVT, 182HP` | |
| `cylinders` | string | `4 Cyl` | |
| `fuel` | string | `Gasoline` | |
| `location` | string | `Clearwater (FL)` | Branch / yard |
| `est_retail_value` | integer | `0` | Estimated retail; `0` when unknown |

### Vehicle record — provenance & bookkeeping
| Field | Type | Example | Notes |
|---|---|---|---|
| `is_insurance` | integer (0/1) | `0` | Whether an insurance seller |
| `seller` | string \| null | `null` | Free-text seller (often null; see `auctions_all_lots_seller`) |
| `currency_code_id` | integer | `1` | FK to `currency` |
| `created_at` | datetime string | `2026-07-18 06:17:57` | When API Auctions indexed the lot |

### Nested — media
| Field | Type | Notes |
|---|---|---|
| `car_photo` | object \| null | `{ id, all_lots_id, photo[] }` |
| `car_photo.photo` | string[] | **Passthrough** image URLs to the source (e.g. `vis.iaai.com/resizer?...`, `cs.copart.com/...`) — not re-hosted |
| `damage_photos` | array | Damage-specific photos; `[]` when none |

### Nested — bidding & sale
| Field | Type | Notes |
|---|---|---|
| `active_bidding` | array | Current live-auction state; empty if not active |
| `active_bidding[].current_bid` | integer | Current high bid (e.g. `125`) |
| `active_bidding[].sale_date` | string (epoch ms) | `"1784554200000"` → parse as Unix ms |
| `active_bidding[].auction` | integer | Auction code (FK) |
| `active_bidding[].auction_info` | object | `{ auction_code, country_name }` |
| `active_bidding[].date_updated` / `bid_updated` | integer | Update timestamps (0 if unset) |
| `sales_history` | array | Past **sold** results with prices; `[]` if never sold |
| `buy_now_car` | object \| null | Buy-now offer if present |
| `buy_now_price_histories` | array | Buy-now price changes over time |

### Nested — seller & reserve
| Field | Type | Notes |
|---|---|---|
| `auctions_all_lots_seller` | object \| null | `{ auctions_all_lots_id, seller_id, lib_auction_seller }` |
| `…lib_auction_seller` | object | `{ id, seller_name, seller_type, seller_code, seller_company_name, seller_company_code, is_insurance }` — e.g. `PEDDLE LLC`, `NON-INSURANCE` |
| `auctions_all_lots_minimum_bid` | object \| null | Seller **reserve**: `{ auctions_all_lots_id, minimum_bid, is_actual }` (was `37750` on a Copart sample; `null` here) |
| `car_info` | object \| null | Decoded VIN spec block; `null` when not decoded |

### Nested — currency
| Field | Type | Example |
|---|---|---|
| `currency` | object | `{ id, name, char_code, iso_code, code_id }` |
| `currency.char_code` | string | `USD` |
| `currency.iso_code` | integer | `840` |

> **Field-presence note:** the schema is shared across auctions, so many fields are
> nullable and populated differently per source. Copart records tend to fill
> `auctions_all_lots_minimum_bid` (reserve) and leave `body_style` null; IAAI records
> tend to fill `body_style`, `transmission`, and richer photo sets. Treat every
> nested object/array as optional.

---

## 5. Error handling

| Condition | HTTP returned | Body |
|---|---|---|
| Invalid/missing `vin` | `400` | class-validator messages |
| Upstream `401` (bad token) | `401` | `{ statusCode, source, message, upstream }` |
| Upstream `402` (no active plan) | `402` | same shape |
| Upstream `422` (bad params) | `422` | same shape |
| Provider unreachable / timeout | `502` | `Bad Gateway` |
| Token missing in `.env` | `500` | config error |

---

## 6. Outcome & verification

**Test:** `GET /api/integrations/apiauctions/car-vin?vin=1N4AL3AP8EN388880&only_with_color=0`
→ **HTTP 200**, 2,674-byte JSON.

Returned vehicle:
- 2014 **Nissan Altima 2.5 S**, IAAI, **Clearwater (FL)**, Silver, Sedan, FWD, Automatic
- Damage: **Normal Wear & Tear** + **Flood**; keys: no; title: **Clear (Florida)**
- Lot `45667622`; seller **PEDDLE LLC** (NON-INSURANCE); 12 photos (IAAI passthrough)
- `active_bidding`: current bid **$125**, sale_date epoch `1784554200000`
- `sales_history`: empty (currently active, not yet sold)
- `api_request_left`: **927,778**

**Cross-check with our scrapers:** this is the exact vehicle that was row 1 of the
IAAI CSV exported by `apps/scrapers/iaai_scraper.py` (lot `45667622`, Clearwater, Flood). The
API's data matches our independent scrape — the two feeds agree.

### Validation cases (also verified)
| Input | Result |
|---|---|
| `vin=!!` | `400` — "vin must be alphanumeric", "≥ 6 chars" |
| missing `vin` | `400` |
| valid VIN, placeholder token | `401` mapped from upstream "Not authorized" |
| valid VIN, real token | `200` with full record |

---

## 7. Next steps (not yet built)
- Typed response model (replace `unknown`) + optional normalization to the
  Copart/IAAI CSV column names for a unified dataset.
- Additional endpoints: `get-car-lot`, v2 `get-cars`, `get-active-lots`, `vin-decoding`.
- Wire into the VIN Intelligence pipeline alongside the `apps/scrapers/` scrapers.
