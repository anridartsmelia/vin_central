# Data-quality report (core data)

What is wrong, or only odd, in the core tables of the platform database, measured, with the number and what it means for the work that follows. The report changes no data. P1.2 is purely additive: it adds views, one small table, two helper functions and four indexes, and it adds no foreign key, no unique constraint, no typed column and no VIN normalisation (all of that waits for P6.1, plan section 5).

**Measured on** the stage database `vin_central_stage` (127.0.0.1:5434), which is a restore of the live database taken at the P0.1 backup, on 2026-10-20. The live database was not queried. Every number below comes from `tools/ci/p12/quality.sql` (SELECT statements only). The block "Facts" at the end of this file holds the same numbers as `key=value` lines; `tools/ci/P1.2.sh` compares them with the database, so a stale report fails the check.

## Summary

| # | Finding | Measured | Consequence |
| --- | --- | --- | --- |
| 1 | Orphan attribute rows (attributes of a VIN that has no `vehicles` row) | 8 rows, 1 VIN | Foreign key work in P6.1 must resolve them first. Not touched here. |
| 2 | Duplicate Copart (vin, lot_number) and IAAI (vin, stock_number) | **0 and 0.** The database already enforces both keys (`uq_copart_vin_lot`, `uq_iaai_vin_stock`). One Copart VIN has two different lots. | The plan's premise (a duplicate report to clear) does not hold on this data. P6.1 has nothing to create for these two keys. |
| 3 | VIN case and shape | 0 of 7,931 differ from `upper(vin)`. 42 are not 17 characters, 43 do not fit the VIN alphabet. | No normalisation. Non-standard ids are real objects (pre-1981 cars, boats, equipment). Validation belongs to the API. |
| 4 | Discovery scan no-op rows in `collection_runs` | 1,121 of 1,123 scan rows found nothing new (99.8%); 93.7% of the whole table | A Nest retention job (P2.4) prunes them. No migration. |
| 5 | Three trust orders in the code | vin-central by field kind, Oracle by field name, Lab copy of the Oracle. They disagree on 6 of 17 fields. | One order is now in the database (`public.source_trust`). On the data the disagreement changes 49 (VIN, field) picks. A decision for the owner. |
| 6 | The stage copy of the lots is stale | Latest lot import 2026-09-07 (Copart) and 2026-07-26 (IAAI); every auction date is past | `v_open_lots` is empty on stage today. Open-lot logic is proven on synthetic rows. |

## 1. Orphan attribute rows

`vehicle_attributes` has 77,221 rows. 8 of them belong to one VIN, `1HGCM82633A004352`, that has no row in `vehicles`. All 8 come from source `nhtsa` (a 2003 Honda Accord decode: body, displacement, fuel, make, manufacturer, model, plant, year) and were written within one second on 2026-09-21 11:54. That VIN has no `nhtsa_decodes` row, no `gathering_jobs` row, no `collection_runs` row, no `vin_lookups` row and no AI assessment. The other 14 VINs with NHTSA attributes all have a decode row.

What can be said: the attributes were written by the provenance service, which creates the `vehicles` row first, so the `vehicles` row (and the raw decode row) was removed afterwards and the attributes were left behind. Who removed it, and why, is not recorded anywhere in the database. The VIN is the well-known sample VIN of NHTSA's documentation, which suggests a manual test.

Effect today: none. Nothing joins `vehicle_attributes` to `vehicles` with an inner join that would drop them; `v_vehicle_profile_v1` starts from `vehicles`, so these 8 rows are invisible to the platform. There is no foreign key, and the 8 rows would make `ALTER TABLE ... ADD FOREIGN KEY ... NOT VALID` followed by `VALIDATE` fail in P6.1. Resolution is a decision for P6.1 (delete the 8 rows, or insert the missing `vehicles` row); neither is done here.

Also measured: every lot row has a `vehicles` row (0 Copart, 0 IAAI without one), and every `vehicles` row has at least one attribute (0 without).

## 2. Duplicate lot keys

The plan expected duplicates for Copart on (vin, lot_number), "3,929 rows, 3,928 distinct VINs", and for IAAI on (vin, stock_number). The measurements:

| Table | Rows | Distinct VINs | Distinct (vin, lot key) | Duplicated keys | NULL keys |
| --- | --- | --- | --- | --- | --- |
| `copart_lots` (vin, lot_number) | 3,929 | 3,928 | 3,929 | **0** | 0 |
| `iaai_lots` (vin, stock_number) | 4,000 | 4,000 | 4,000 | **0** | 0 |

The "3,929 rows over 3,928 VINs" is not a duplicate key: it is one VIN, `1GYFK66867R425064`, listed twice with two different lot numbers (59748726 and 67683616), a car that was offered again. IAAI has no lot_number column (its key is the stock number) and no VIN appears twice. No VIN is in both lot tables.

The database already holds the unique constraints the plan wanted P6.1 to create: `uq_copart_vin_lot` on `copart_lots (vin, lot_number)`, `uq_iaai_vin_stock` on `iaai_lots (vin, stock_number)` and `uq_attr_vin_name_source` on `vehicle_attributes (vin, name, source)` (they come from the TypeORM entities). There are no foreign keys on the four core tables. Consequences for P6.1:

- the unique indexes on the lot tables are not to be created, they exist; the P6.1 item reduces to checking them and deciding on NOT NULL for the key columns (a unique constraint lets any number of NULL keys through; there are 0 today);
- a lot keyed on (vin, lot_number) means the profile and lot views must expect more than one lot per VIN: `v_lots` is one row per lot, and a caller that wants the current lot picks by `auction_at` or `imported_at`.

## 3. VIN case and shape

| Check | Result |
| --- | --- |
| `vin <> upper(vin)` in `vehicles`, `vehicle_attributes`, `copart_lots`, `iaai_lots` | 0, 0, 0, 0 |
| padded with white space (`vehicles`) | 0 |
| not 17 characters (`vehicles`) | 42 (Copart lots 29, IAAI lots 13) |
| not matching the VIN alphabet (no I, O, Q) or not 17 characters (`vehicles`) | 43 |

The 42 short ids are lengths 6 to 16: pre-1981 vehicles (a 1971 Chevelle, a 1965 Impala, a 1963 Impala), a boat on a trailer, a portable clamp frame. They are real lots. The one 17-character VIN that does not fit the alphabet, `1FTKR1EDOAPA47764`, has the letter O where a zero belongs: a data-entry error at the source. Decision recorded: **no VIN normalisation** (nothing differs from `upper(vin)`), and no cleaning of these rows. What the platform needs is one validator at the API edge that accepts a non-standard id as such (and says that no decode or forecast exists for it) instead of treating it as an error; that is not a database matter.

`upper(vin)` expression indexes were added (migration `public/0004`) because the VIN Oracle still looks vehicles up with `upper(vin) = upper($1)`, which cannot use the primary key. New code looks up `vin = $1`.

## 4. `collection_runs`: discovery scans that found nothing

| | |
| --- | --- |
| `collection_runs` rows | 1,197 |
| `discovery_scan` rows | 1,123, from 2026-08-11 to 2026-10-20, on 56 days, 20.1 per active day (hourly, 24 on a full day) |
| of which created no candidate (`details.created = 0`) | **1,121 (99.8%)**, 93.7% of the whole table |
| of which found something | 2: 2026-08-11 (2,500 new candidates) and 2026-09-07 (524 new candidates) |
| bytes of the no-op rows | 412,528 of the table's 745,472 bytes in total (about 55%) |

The 1,121 no-op rows repeat two messages (`0 new candidate(s) from 3,024 matches`: 794 times; `... from 2,500 matches`: 327 times) with identical criteria. They carry no information beyond "the scan ran". The two productive rows are the only ones that record an event. The table is an audit log of triggers, so the pruning rule must keep every non-scan row and every scan row that created something, and may drop or compact the no-op scans older than N days (suggested: keep the last 7 days of no-ops). This is the Nest retention job of P2.4, not a migration; this package only measures it. No row was deleted.

Other sources in the table are small: 14 rows have status `skipped` (collect_vin 5, collect_carfax 5, collect_autohelperbot 4), 6 are errors (collect_autohelperbot 3, sync_myauto 3).

## 5. The trust orders, and where they disagree

Three lists exist in the code:

| Order | Where | Shape |
| --- | --- | --- |
| vin-central | `apps/backend/src/provenance/attribute-priority.ts` `PRIORITY` | one list per field kind: specs, market, history, other. It writes the headline columns of `vehicles`. **This is the order in force.** |
| Oracle | `vin-oracle/backend/vinoracle/resolve.py` `TRUST` and `DEFAULT_ORDER` | one list per field name (17 fields) and a default list |
| Lab | `vin-demand-lab/backend/demandlab/vinprice/estimate.py` `TRUST` and `_DEFAULT_ORDER` | a copy of the Oracle list, without `secondary_damage`, with the default list ending in `vin-central` instead of `carfax` |

`public.source_trust` now holds the vin-central order (21 rows) and the Oracle order (53 field rows and 6 default rows) as data. The view `public.v_vehicle_profile_v1` uses the vin-central order only. `public.v_source_trust_diff_v1` lists the differences per Oracle field. A generated check (`public.db.test.js`, S1 and S2) compares the table with the TypeScript lists (loaded from the build), with the Oracle lists (parsed from the Python source with `ast`) and verifies that the Lab copy equals the Oracle list except for the one recorded gap.

For 11 of the 17 fields the two orders rank the sources both name in the same relative order; the vin-central lists are only longer (they also name `autoastat` and `autocheck`, and sometimes sources the Oracle leaves out). For 6 fields the relative order differs, in each case because the vin-central market list puts `apiauctions` FIRST, where the Oracle puts it after the auction houses:

| Field | Oracle order | Order in force (market) |
| --- | --- | --- |
| mileage | copart, iaai, apiauctions, autohelperbot | apiauctions, copart, iaai, autohelperbot, autoastat, autocheck |
| primary_damage | copart, iaai, apiauctions, autohelperbot | the same market list |
| secondary_damage | copart, iaai, apiauctions, autohelperbot | the same market list |
| title | copart, iaai, apiauctions | the same market list |
| location | copart, iaai, apiauctions | the same market list |
| current_bid | copart, apiauctions | the same market list |

The Oracle's own comment gives its argument: condition comes from whoever holds the vehicle (the auction house photographed it), identity from the VIN decode. The vin-central order was never argued in the code.

**Measured effect on the data** (attributes with a non-empty value; a pick "differs" when the two orders choose a different source): over all 7,931 VINs the orders choose a different source for **49 (VIN, field) pairs**, all of them VINs for which `apiauctions` holds a claim (it has attributes for only 14 VINs, from 19 raw records):

| Field | VINs with two or more claims | Different source chosen | Different value chosen (after trim and lower case) |
| --- | --- | --- | --- |
| mileage | 13 | 12 | 12 |
| title | 12 | 12 | 12 |
| location | 12 | 12 | 3 |
| primary_damage | 13 | 12 | 1 |
| secondary_damage | 5 | 1 | 0 |
| current_bid | none with two claims | 0 | 0 |

So for 12 VINs the mileage the Oracle shows (the auction house's) is not the mileage `vehicles.mileage` holds (apiauctions'). The platform now has one profile; which order wins is a decision for the owner and, if the Oracle's is chosen, it is one new migration that rewrites the vin-central market rows plus a recompute of the six headline columns (the claims in `v_vehicle_profile_v1.fields` carry `rank` and `source`, so a caller can also apply the other order itself). Any such change must be listed in `docs/parity-deltas.md`. Until decided, **the profile view equals the `vehicles` row on all 7,931 VINs** (test P1: 0 differences, including the deterministic 500-VIN sample the plan asks for), which keeps every number that today reads `vehicles` unchanged.

## 6. How current the stage copy of the lot data is

| Fact | Value |
| --- | --- |
| Latest `copart_lots.imported_at` | 2026-09-07 |
| Latest `iaai_lots.imported_at` | 2026-07-26 |
| Latest attribute change (`vehicle_attributes.observed_at`) | 2026-09-21 |
| Latest auction time of any lot | 2026-09-08 |
| Lots whose auction time is not understood by `v_lots` | 0 of 7,929 (Copart 0, IAAI 0) |

Everything in the stage copy was auctioned before 2026-09-09, so `v_open_lots` returns no row on stage now. That is correct, not a defect of the view: the semantics (a lot is open when its auction time is known and not past) are tested on synthetic future lots in a scratch database. A real check of the open-lot logic and of the bid-age decision against current data needs a fresh lot import, which the stage cannot do (scrapers are off by design).

Two timing caveats that matter to the bid-age rule (answer contract section 8): `imported_at` is the time the row was FIRST created, and `observed_at` the time the row last CHANGED. Neither is "last seen". Both only make a value look older than it is.

## 7. Other measured facts

- `vehicle_attributes`: 22 attribute names, each with exactly one field kind; no row without a value; every source that appears (nhtsa, apiauctions, copart, iaai, autohelperbot, carfax) is in a trust list.
- Auction dates are printed text. Copart: `07/21/2026 06:00 pm GMT+4` (month first, GMT offset). IAAI: `Tue Jul 21, 10:30am CDT`, no year (the view infers it from the weekday and the import date; see the comment on `public.iaai_auction_at`).
- Odometer and bid values are text with units and separators (`123,456 A`, `1,200 USD`, `4,466 mi 7,187 km`). Parsing them into numbers is the typed-column work of P6.1; this package does not do it.

## What this package did not do

No foreign key, no unique constraint or index on an existing table, no typed column, no VIN normalisation, no deletion of the orphan rows, no pruning of `collection_runs`. The four indexes it added are ordinary non-unique expression indexes created with `CREATE INDEX CONCURRENTLY`.

## Facts

The lines between the markers are compared with the database by `tools/ci/P1.2.sh` (`psql -X -At -F '=' -f tools/ci/p12/quality.sql`). They are the source of the numbers above.

<!-- p12-facts:begin -->
vehicles=7931
vehicle_attributes=77221
copart_lots=3929
iaai_lots=4000
collection_runs=1197
existing_unique_copart_lots=uq_copart_vin_lot
existing_unique_iaai_lots=uq_iaai_vin_stock
existing_unique_vehicle_attributes=uq_attr_vin_name_source
existing_foreign_keys_on_core_tables=0
orphan_attribute_rows=8
orphan_attribute_vins=1
orphan_attribute_vin_list=1HGCM82633A004352
orphan_attribute_sources=nhtsa
lots_without_vehicle_copart=0
lots_without_vehicle_iaai=0
vehicles_without_attributes=0
copart_distinct_vins=3928
copart_null_lot_number=0
copart_duplicate_vin_lot_keys=0
copart_rows_in_duplicate_keys=0
copart_vins_with_several_lots=1
copart_vins_with_several_lots_list=1GYFK66867R425064 (59748726 and 67683616)
iaai_distinct_vins=4000
iaai_null_stock_number=0
iaai_duplicate_vin_stock_keys=0
iaai_vins_with_several_lots=0
vins_in_both_lot_tables=0
vin_not_upper_vehicles=0
vin_not_upper_attributes=0
vin_not_upper_copart=0
vin_not_upper_iaai=0
vin_padded_vehicles=0
vin_not_17_chars_vehicles=42
vin_bad_chars_vehicles=43
attribute_rows_without_value=0
attribute_names=22
attribute_names_with_two_field_kinds=0
attribute_sources_not_in_any_trust_list=
discovery_scan_runs=1123
discovery_scan_noop_runs=1121
discovery_scan_productive_runs=2
discovery_scan_noop_share_pct=99.8
collection_runs_noop_share_pct=93.7
discovery_scan_first_run=2026-08-11
discovery_scan_last_run=2026-10-20
discovery_scan_days_with_runs=56
discovery_scan_runs_per_active_day=20.1
discovery_scan_noop_bytes=412528
collection_runs_table_bytes=745472
collection_runs_status_collect_vin_skipped=5
collection_runs_status_sync_myauto_success=8
collection_runs_status_import_copart_success=2
collection_runs_status_collect_autohelperbot_success=10
collection_runs_status_collect_carfax_success=9
collection_runs_status_collect_autohelperbot_skipped=4
collection_runs_status_import_iaai_success=1
collection_runs_status_collect_vin_success=24
collection_runs_status_sync_myauto_error=3
collection_runs_status_collect_autohelperbot_error=3
collection_runs_status_collect_carfax_skipped=5
collection_runs_skipped_all_sources=14
copart_lots_last_imported=2026-09-07
iaai_lots_last_imported=2026-07-26
attributes_last_observed=2026-09-21
copart_auction_dates_unparsed=0
iaai_auction_dates_unparsed=0
latest_auction_at_any_lot=2026-09-08
trust_diff_location=multi_claim=12 source_differs=12 value_differs=3
trust_diff_mileage=multi_claim=13 source_differs=12 value_differs=12
trust_diff_primary_damage=multi_claim=13 source_differs=12 value_differs=1
trust_diff_secondary_damage=multi_claim=5 source_differs=1 value_differs=0
trust_diff_title=multi_claim=12 source_differs=12 value_differs=12
trust_diff_total_source_differs=49
<!-- p12-facts:end -->
