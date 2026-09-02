# Data Dictionary — VIN Intelligence Sources

All fields we currently collect, grouped by source, with description and a real
example. **VIN is the common join key across every source.** (autoastat excluded.)

Sources:
1. Copart CSV — `apps/scrapers/scraper.py` → `apps/scrapers/data/copart_inventory_*.csv`
2. IAAI CSV — `apps/scrapers/iaai_scraper.py` → `apps/scrapers/data/iaai_search_*.csv`
3. API Auctions — `integrations-api` `GET /api/integrations/apiauctions/car-vin`
4. NHTSA vPIC — `integrations-api` `GET /api/integrations/nhtsa/decode-vin`

Examples below use two real vehicles we pulled:
- Copart: 2025 GMC Acadia, VIN `1GKENNRS4SJ261545`, lot 99882255
- IAAI / API Auctions / NHTSA: 2014 Nissan Altima, VIN `1N4AL3AP8EN388880`, lot 45667622

---

## 1. Copart CSV — 21 columns

Bulk inventory export. One row per lot.

| Field | Description | Example |
|---|---|---|
| `Lot URL` | Direct link to the Copart lot page | `https://www.copart.com/lot/99882255/salvage-2025-gmc-acadia-elevation-nj-trenton` |
| `Lot/Inv #` | Copart lot / inventory number (unique lot id) | `99882255` |
| `Est. Retail value` | Estimated retail value, with currency | `46,990 USD` |
| `Sale date` | Scheduled auction date/time (with TZ offset) | `07/20/2026 06:00 pm GMT+4` |
| `Year` | Model year | `2025` |
| `Make` | Manufacturer | `GMC` |
| `Model` | Model name | `ACADIA` |
| `Engine type` | Engine displacement + cylinders (free text) | `2.5L  4` |
| `Cylinders` | Cylinder count | `4` |
| `VIN` | Vehicle Identification Number **(join key)** | `1GKENNRS4SJ261545` |
| `Title code` | Title / document type | `CERT OF TITLE-SALVAGE` |
| `Odometer` | Odometer reading + brand flag | `0 N` |
| `Odometer description` | Odometer status text | `NOT ACTUAL` |
| `Damage description` | Primary damage | `ALL OVER` |
| `Current bid` | Current high bid, with currency | `800 USD` |
| `My bid` | Your account's bid on this lot | `0 USD` |
| `Item number` | Sale sequence / item number in the sale | `3016` |
| `Sale name` | Selling location / yard | `NJ - TRENTON` |
| `Auto grade` | Copart condition grade (0 = not graded) | `0` |
| `Sale light` | Sale light status (Green/Yellow/Red/N-A) | `N/A` |
| `Announcements` | Auctioneer announcements | `N/A` |

---

## 2. IAAI CSV — 29 columns

Bulk search export. One row per lot.

| Field | Description | Example |
|---|---|---|
| `Auction Date` | Auction date/time (with TZ) | `Mon Jul 20, 8:30am CDT` |
| `Branch Name` | IAAI branch / yard | `Clearwater` |
| `Stock Number` | IAAI stock (lot) number | `45667622` |
| `Year` | Model year | `2014` |
| `Make` | Manufacturer | `NISSAN` |
| `Model` | Model name | `ALTIMA` |
| `Series Name` | Trim / series | `2.5 S` |
| `Title/Sale Document` | Title or sale-doc type | `Clear` |
| `Public` | Whether open to public buyers | `NO` |
| `Primary Damage` | Primary damage type | `Normal Wear & Tear` |
| `Secondary Damage` | Secondary damage type | `Flood` |
| `Loss Type` | Loss classification (may be blank) | `` |
| `Timed Auction` | Timed-auction flag | `NO` |
| `Odometer` | Odometer reading + unit | `1 mi` |
| `ODO Status` | Odometer status / readability | `Inoperable Digital Dash` |
| `Start Code` | Run/start condition | `Stationary` |
| `Air Bags` | Airbag status | `Intact Airbags` |
| `Key` | Key present (may be blank) | `` |
| `Engine` | Engine description | `2.5L I-4 DOHC, VVT, 182HP` |
| `Fuel Type` | Fuel type | `Gasoline` |
| `Cylinders` | Cylinder count | `4 Cyl` |
| `Vin#` | Vehicle Identification Number **(join key)** | `1N4AL3AP8EN388880` |
| `Market` | Marketplace / region | `IAA United States` |
| `Seller` | Seller name (may be blank) | `` |
| `Offsite` | Offsite-lot flag | `NO` |
| `Lane` | Auction lane | `B` |
| `Run` | Run number within the lane | `138` |
| `Aisle` | Physical aisle location | `BB ` |
| `Stall` | Physical stall location | `5` |

---

## 3. API Auctions — `get-car-vin` response

`GET /api/integrations/apiauctions/car-vin?vin=<VIN>&only_with_color=0`
Returns `{ result: [ <vehicle> ], api_request_left }`.

### Top level
| Field | Type | Description | Example |
|---|---|---|---|
| `result` | array | Vehicle records for the VIN (usually 1) | `[ {...} ]` |
| `api_request_left` | integer | Requests remaining on the token/plan | `927778` |

### Vehicle — identity & classification
| Field | Type | Description | Example |
|---|---|---|---|
| `id` | int | Internal lot record id (`all_lots_id`) | `514684529` |
| `auction_name` | string | Source auction | `IAAI` |
| `vin` | string | VIN **(join key)** | `1N4AL3AP8EN388880` |
| `lot_number` | int | Source lot/stock number | `45667622` |
| `year` | int | Model year | `2014` |
| `make` | string | Manufacturer | `NISSAN` |
| `model` | string | Model | `ALTIMA` |
| `series` | string | Trim/series | `2.5 S` |
| `vehicle_type` | string | Vehicle category | `AUTOMOBILE` |
| `body_style` | string\|null | Body style | `Sedan` |

### Vehicle — condition & specs
| Field | Type | Description | Example |
|---|---|---|---|
| `color` | string | Exterior color | `Silver` |
| `odometer` | int | Odometer reading | `1` |
| `primary_damage` | string | Primary damage | `Normal Wear & Tear` |
| `secondary_damage` | string\|null | Secondary damage | `Flood` |
| `highlights` | string | Run/condition note | `Stationary` |
| `car_keys` | string | Keys present | `no` |
| `doc_type` | string | Title / doc type (with state) | `Clear (Florida)` |
| `drive` | string | Drivetrain | `Front Wheel Drive` |
| `transmission` | string\|null | Transmission | `Automatic` |
| `engine_type` | string | Engine description | `2.5L I-4 DOHC, VVT, 182HP` |
| `cylinders` | string | Cylinders | `4 Cyl` |
| `fuel` | string | Fuel type | `Gasoline` |
| `location` | string | Branch / yard | `Clearwater (FL)` |
| `est_retail_value` | int | Estimated retail (0 if unknown) | `0` |

### Vehicle — provenance & bookkeeping
| Field | Type | Description | Example |
|---|---|---|---|
| `is_insurance` | int(0/1) | Insurance seller flag | `0` |
| `seller` | string\|null | Free-text seller (often null) | `null` |
| `currency_code_id` | int | FK into `currency` | `1` |
| `created_at` | datetime | When API Auctions indexed the lot | `2026-07-18 06:17:57` |

### Vehicle — nested: media
| Field | Type | Description | Example |
|---|---|---|---|
| `car_photo` | object\|null | `{ id, all_lots_id, photo[] }` | — |
| `car_photo.photo[]` | string[] | Passthrough image URLs (not re-hosted) | `https://vis.iaai.com/resizer?imageKeys=46166194~SID~B745~S0~I1~...` |
| `damage_photos` | array | Damage-specific photos (`[]` if none) | `[]` |

### Vehicle — nested: bidding & sale
| Field | Type | Description | Example |
|---|---|---|---|
| `active_bidding[]` | array | Current live-auction state (empty if inactive) | — |
| `active_bidding[].current_bid` | int | Current high bid | `125` |
| `active_bidding[].sale_date` | string(epoch ms) | Sale date, Unix milliseconds | `"1784554200000"` |
| `active_bidding[].auction` | int | Auction code | `1` |
| `active_bidding[].auction_info` | object | `{ auction_code, country_name }` | `{1, "United States"}` |
| `active_bidding[].date_updated` / `bid_updated` | int | Update stamps (0 if unset) | `0` |
| `sales_history[]` | array | Past **sold** results w/ prices (`[]` if never sold) | `[]` |
| `buy_now_car` | object\|null | Buy-now offer if present | `null` |
| `buy_now_price_histories[]` | array | Buy-now price changes | `[]` |

### Vehicle — nested: seller & reserve
| Field | Type | Description | Example |
|---|---|---|---|
| `auctions_all_lots_seller` | object\|null | Seller linkage | — |
| `…lib_auction_seller.seller_type` | string | Seller type | `NON-INSURANCE` |
| `…lib_auction_seller.seller_company_name` | string\|null | Seller company | `PEDDLE LLC` |
| `…lib_auction_seller.is_insurance` | int(0/1) | Insurance flag | `0` |
| `auctions_all_lots_minimum_bid` | object\|null | **Seller reserve**: `{ minimum_bid, is_actual }` | `null` (Copart sample: `37750`) |
| `car_info` | object\|null | Decoded VIN spec block (often null) | `null` |

### Vehicle — nested: currency
| Field | Type | Description | Example |
|---|---|---|---|
| `currency.char_code` | string | Currency code | `USD` |
| `currency.iso_code` | int | ISO 4217 numeric | `840` |

> Field presence varies by source (shared schema). Copart records tend to fill
> `auctions_all_lots_minimum_bid` and leave `body_style` null; IAAI fills
> `body_style`, `transmission`, and richer photo sets. Treat nested fields as optional.

---

## 4. NHTSA vPIC — `decode-vin` response

`GET /api/integrations/nhtsa/decode-vin?vin=<VIN>&modelyear=<YYYY>`
Free, no key. Returns a wrapper + `result` (the flat vPIC field set, ~150 fields;
only populated ones shown — empty = NHTSA has no data for that variable).

### Wrapper
| Field | Type | Description | Example |
|---|---|---|---|
| `vin` | string | Echoed VIN **(join key)** | `1N4AL3AP8EN388880` |
| `errorCode` | string | `"0"` = clean decode | `0` |
| `errorText` | string | Human-readable decode status | `0 - VIN decoded clean. Check Digit (9th position) is correct` |
| `count` | int | Number of result rows | `1` |
| `message` | string | vPIC status note | `Results returned successfully...` |
| `result` | object | Flat decoded fields (below) | — |

### result — identity
| Field | Description | Example |
|---|---|---|
| `VIN` | VIN | `1N4AL3AP8EN388880` |
| `Make` / `MakeID` | Make + vPIC id | `NISSAN` / `478` |
| `Model` / `ModelID` | Model + vPIC id | `Altima` / `1904` |
| `ModelYear` | Model year | `2014` |
| `Manufacturer` / `ManufacturerId` | Building manufacturer + id | `NISSAN NORTH AMERICA, INC.` / `997` |
| `VehicleType` | Vehicle category | `PASSENGER CAR` |
| `VehicleDescriptor` | VIN pattern (WMI+VDS) | `1N4AL3AP*EN` |

### result — body & drivetrain
| Field | Description | Example |
|---|---|---|
| `BodyClass` | Body style | `Sedan/Saloon` |
| `Doors` | Door count | `4` |
| `DriveType` | Drive configuration | `4x2` |
| `DisplacementL` / `DisplacementCC` / `DisplacementCI` | Engine displacement (L / cc / ci) | `2.5` / `2500.0` / `152.6` |
| `FuelTypePrimary` | Primary fuel | `Gasoline` |
| `GVWR` / `GVWR_to` | Gross vehicle weight rating class | `Class 1: 6,000 lb or less (2,722 kg or less)` |

### result — safety equipment
| Field | Description | Example |
|---|---|---|
| `AirBagLocFront` | Front airbag locations | `1st Row (Driver and Passenger)` |
| `AirBagLocSide` | Side airbag locations | `1st Row (Driver and Passenger)` |
| `AirBagLocCurtain` | Curtain airbag locations | `1st and 2nd Rows` |
| `SeatBeltsAll` | Seatbelt type | `Manual` |
| `OtherRestraintSystemInfo` | Additional restraint notes | `2nd row outboard and 3-pt manual belts...` |
| `TPMS` | Tire-pressure monitoring type | `Direct` |

### result — plant / origin
| Field | Description | Example |
|---|---|---|
| `PlantCity` | Assembly plant city | `CANTON` |
| `PlantState` | Assembly plant state | `MISSISSIPPI` |
| `PlantCountry` | Assembly plant country | `UNITED STATES (USA)` |
| `PlantCompanyName` | Plant company | `Canton Plant` |

> vPIC also returns many `Not Applicable` fields for other vehicle classes
> (`BusType`, `TrailerType`, `MotorcycleChassisType`, `CustomMotorcycleType`, `BedType`,
> `BusFloorConfigType`, etc.) and ~110 additional fields that are empty when NHTSA
> has no data. Use `DecodeVinValuesExtended` for the widest set.

---

## Cross-source overlap (join on VIN)

| Concept | Copart CSV | IAAI CSV | API Auctions | NHTSA |
|---|---|---|---|---|
| VIN | `VIN` | `Vin#` | `vin` | `VIN` |
| Year/Make/Model | ✓ | ✓ | ✓ | ✓ (authoritative) |
| Lot number | `Lot/Inv #` | `Stock Number` | `lot_number` | — |
| Damage | `Damage description` | `Primary/Secondary Damage` | `primary/secondary_damage` | — |
| Odometer | `Odometer` | `Odometer` | `odometer` | — |
| Title | `Title code` | `Title/Sale Document` | `doc_type` | — |
| Current bid | `Current bid` | — | `active_bidding.current_bid` | — |
| Seller reserve | — | — | `auctions_all_lots_minimum_bid` | — |
| Sale history / bid trail | — | — | `sales_history` / `active_bidding` | — |
| Photos | — | — | `car_photo.photo[]` | — |
| Factory specs (engine, plant, safety) | partial | partial | partial | ✓ (authoritative) |

**Takeaway:** the CSVs give bulk current-inventory snapshots; API Auctions adds
sale history / bids / reserve / photos per VIN; NHTSA adds authoritative factory
specs. All join on VIN.
