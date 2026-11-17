-- tools/ci/p12/quality.sql (P1.2) - the numbers behind docs/data-quality-report.md. READ ONLY: SELECT statements only.
-- Run:  psql -X -At -F '=' -f quality.sql     (output: key=value lines; tools/ci/P1.2.sh compares the block of facts in the report)
-- Nothing here changes data; it is safe against any copy of the core database. Run as a role that can read the base tables.

-- ---- size
SELECT 'vehicles', count(*) FROM vehicles;
SELECT 'vehicle_attributes', count(*) FROM vehicle_attributes;
SELECT 'copart_lots', count(*) FROM copart_lots;
SELECT 'iaai_lots', count(*) FROM iaai_lots;
SELECT 'collection_runs', count(*) FROM collection_runs;

-- ---- keys that already exist (the report is about duplicates and orphans; the constraints below are what the database enforces today)
SELECT 'existing_unique_' || conrelid::regclass::text, string_agg(conname, ',' ORDER BY conname)
  FROM pg_constraint WHERE contype = 'u' AND conrelid IN ('copart_lots'::regclass, 'iaai_lots'::regclass, 'vehicle_attributes'::regclass) GROUP BY conrelid;
SELECT 'existing_foreign_keys_on_core_tables', count(*)
  FROM pg_constraint WHERE contype = 'f' AND conrelid IN ('vehicles'::regclass, 'vehicle_attributes'::regclass, 'copart_lots'::regclass, 'iaai_lots'::regclass);

-- ---- orphan attribute rows (vehicle_attributes.vin with no vehicles row)
SELECT 'orphan_attribute_rows', count(*) FROM vehicle_attributes a WHERE NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.vin = a.vin);
SELECT 'orphan_attribute_vins', count(DISTINCT a.vin) FROM vehicle_attributes a WHERE NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.vin = a.vin);
SELECT 'orphan_attribute_vin_list', COALESCE(string_agg(DISTINCT a.vin, ','), '') FROM vehicle_attributes a WHERE NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.vin = a.vin);
SELECT 'orphan_attribute_sources', COALESCE(string_agg(DISTINCT a.source, ','), '') FROM vehicle_attributes a WHERE NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.vin = a.vin);
SELECT 'lots_without_vehicle_copart', count(*) FROM copart_lots c WHERE NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.vin = c.vin);
SELECT 'lots_without_vehicle_iaai', count(*) FROM iaai_lots c WHERE NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.vin = c.vin);
SELECT 'vehicles_without_attributes', count(*) FROM vehicles v WHERE NOT EXISTS (SELECT 1 FROM vehicle_attributes a WHERE a.vin = v.vin);

-- ---- duplicates: Copart (vin, lot_number), IAAI (vin, stock_number)
SELECT 'copart_distinct_vins', count(DISTINCT vin) FROM copart_lots;
SELECT 'copart_null_lot_number', count(*) FROM copart_lots WHERE lot_number IS NULL;
SELECT 'copart_duplicate_vin_lot_keys', count(*) FROM (SELECT 1 FROM copart_lots GROUP BY vin, lot_number HAVING count(*) > 1) x;
SELECT 'copart_rows_in_duplicate_keys', COALESCE(sum(n), 0) FROM (SELECT count(*) AS n FROM copart_lots GROUP BY vin, lot_number HAVING count(*) > 1) x;
SELECT 'copart_vins_with_several_lots', count(*) FROM (SELECT 1 FROM copart_lots GROUP BY vin HAVING count(*) > 1) x;
SELECT 'copart_vins_with_several_lots_list', COALESCE(string_agg(vin || ' (' || lots || ')', '; ' ORDER BY vin), '')
  FROM (SELECT vin, string_agg(lot_number, ' and ' ORDER BY lot_number) AS lots FROM copart_lots GROUP BY vin HAVING count(*) > 1) x;
SELECT 'iaai_distinct_vins', count(DISTINCT vin) FROM iaai_lots;
SELECT 'iaai_null_stock_number', count(*) FROM iaai_lots WHERE stock_number IS NULL;
SELECT 'iaai_duplicate_vin_stock_keys', count(*) FROM (SELECT 1 FROM iaai_lots GROUP BY vin, stock_number HAVING count(*) > 1) x;
SELECT 'iaai_vins_with_several_lots', count(*) FROM (SELECT 1 FROM iaai_lots GROUP BY vin HAVING count(*) > 1) x;
SELECT 'vins_in_both_lot_tables', count(*) FROM (SELECT vin FROM copart_lots INTERSECT SELECT vin FROM iaai_lots) x;

-- ---- VIN shape (no normalisation is planned: these are the measurements that justify it)
SELECT 'vin_not_upper_vehicles', count(*) FROM vehicles WHERE vin <> upper(vin);
SELECT 'vin_not_upper_attributes', count(*) FROM vehicle_attributes WHERE vin <> upper(vin);
SELECT 'vin_not_upper_copart', count(*) FROM copart_lots WHERE vin <> upper(vin);
SELECT 'vin_not_upper_iaai', count(*) FROM iaai_lots WHERE vin <> upper(vin);
SELECT 'vin_padded_vehicles', count(*) FROM vehicles WHERE vin <> btrim(vin);
SELECT 'vin_not_17_chars_vehicles', count(*) FROM vehicles WHERE length(vin) <> 17;
SELECT 'vin_bad_chars_vehicles', count(*) FROM vehicles WHERE vin !~ '^[A-HJ-NPR-Z0-9]{17}$';

-- ---- attributes
SELECT 'attribute_rows_without_value', count(*) FROM vehicle_attributes WHERE value IS NULL OR value = '';
SELECT 'attribute_names', count(DISTINCT name) FROM vehicle_attributes;
SELECT 'attribute_names_with_two_field_kinds', count(*) FROM (SELECT name FROM vehicle_attributes GROUP BY name HAVING count(DISTINCT field_kind) > 1) x;
SELECT 'attribute_sources_not_in_any_trust_list', COALESCE(string_agg(DISTINCT a.source, ','), '')
  FROM vehicle_attributes a WHERE NOT EXISTS (SELECT 1 FROM source_trust t WHERE t.source = a.source);

-- ---- collection_runs: the discovery scan writes a row every time it runs, also when it found nothing new
SELECT 'discovery_scan_runs', count(*) FROM collection_runs WHERE source = 'discovery_scan';
SELECT 'discovery_scan_noop_runs', count(*) FROM collection_runs WHERE source = 'discovery_scan' AND COALESCE((details ->> 'created')::integer, 0) = 0;
SELECT 'discovery_scan_productive_runs', count(*) FROM collection_runs WHERE source = 'discovery_scan' AND COALESCE((details ->> 'created')::integer, 0) > 0;
SELECT 'discovery_scan_noop_share_pct', round(100.0 * count(*) FILTER (WHERE COALESCE((details ->> 'created')::integer, 0) = 0) / NULLIF(count(*), 0), 1) FROM collection_runs WHERE source = 'discovery_scan';
SELECT 'collection_runs_noop_share_pct', round(100.0 * count(*) FILTER (WHERE source = 'discovery_scan' AND COALESCE((details ->> 'created')::integer, 0) = 0) / NULLIF(count(*), 0), 1) FROM collection_runs;
SELECT 'discovery_scan_first_run', min(started_at)::date FROM collection_runs WHERE source = 'discovery_scan';
SELECT 'discovery_scan_last_run', max(started_at)::date FROM collection_runs WHERE source = 'discovery_scan';
SELECT 'discovery_scan_days_with_runs', count(DISTINCT started_at::date) FROM collection_runs WHERE source = 'discovery_scan';
SELECT 'discovery_scan_runs_per_active_day', round(count(*)::numeric / NULLIF(count(DISTINCT started_at::date), 0), 1) FROM collection_runs WHERE source = 'discovery_scan';
SELECT 'discovery_scan_noop_bytes', COALESCE(sum(pg_column_size(c.*)), 0) FROM collection_runs c WHERE source = 'discovery_scan' AND COALESCE((details ->> 'created')::integer, 0) = 0;
SELECT 'collection_runs_table_bytes', pg_total_relation_size('collection_runs');
SELECT 'collection_runs_status_' || source || '_' || status, count(*) FROM collection_runs WHERE source <> 'discovery_scan' GROUP BY source, status;
SELECT 'collection_runs_skipped_all_sources', count(*) FROM collection_runs WHERE status = 'skipped';

-- ---- freshness of the copies the profile and lot views read
SELECT 'copart_lots_last_imported', max(imported_at)::date FROM copart_lots;
SELECT 'iaai_lots_last_imported', max(imported_at)::date FROM iaai_lots;
SELECT 'attributes_last_observed', max(observed_at)::date FROM vehicle_attributes;
SELECT 'copart_auction_dates_unparsed', count(*) FROM copart_lots WHERE public.copart_sale_at(sale_date) IS NULL;
SELECT 'iaai_auction_dates_unparsed', count(*) FROM iaai_lots WHERE public.iaai_auction_at(auction_date, imported_at) IS NULL;
SELECT 'latest_auction_at_any_lot', max(auction_at)::date FROM public.v_lots;

-- ---- trust-order differences measured on the data (Oracle order against the order in force, per attribute name)
--   multi_claim: VINs with at least two non-empty claims for the name;  source_differs: the two orders choose a different source;
--   value_differs: ... and the chosen values differ after trim and lower-case.
WITH c AS (
  SELECT a.vin, a.name, a.source, a.value, a.id,
         COALESCE(t.rank, 999) AS r_central,
         CASE WHEN EXISTS (SELECT 1 FROM source_trust f WHERE f.order_name = 'oracle' AND f.scope = 'field' AND f.key = a.name)
              THEN COALESCE((SELECT f.rank FROM source_trust f WHERE f.order_name = 'oracle' AND f.scope = 'field' AND f.key = a.name AND f.source = a.source), 999)
              ELSE COALESCE((SELECT d.rank FROM source_trust d WHERE d.order_name = 'oracle' AND d.scope = 'default' AND d.source = a.source), 999)
         END AS r_oracle
    FROM vehicle_attributes a
    LEFT JOIN source_trust t ON t.order_name = 'vin-central' AND t.scope = 'field_kind' AND t.key = a.field_kind AND t.source = a.source
   WHERE a.value IS NOT NULL AND a.value <> ''
), pick AS (
  SELECT vin, name,
         count(*) AS n,
         (array_agg(source ORDER BY r_central, source, id))[1] AS s_central,
         (array_agg(source ORDER BY r_oracle,  source, id))[1] AS s_oracle,
         lower(btrim((array_agg(value ORDER BY r_central, source, id))[1])) AS v_central,
         lower(btrim((array_agg(value ORDER BY r_oracle,  source, id))[1])) AS v_oracle
    FROM c GROUP BY vin, name
)
SELECT 'trust_diff_' || name,
       'multi_claim=' || count(*) FILTER (WHERE n > 1) || ' source_differs=' || count(*) FILTER (WHERE s_central <> s_oracle) || ' value_differs=' || count(*) FILTER (WHERE v_central <> v_oracle)
  FROM pick GROUP BY name HAVING count(*) FILTER (WHERE s_central <> s_oracle) > 0 ORDER BY name;
WITH c AS (
  SELECT a.vin, a.name, a.source, a.value, a.id,
         COALESCE(t.rank, 999) AS r_central,
         CASE WHEN EXISTS (SELECT 1 FROM source_trust f WHERE f.order_name = 'oracle' AND f.scope = 'field' AND f.key = a.name)
              THEN COALESCE((SELECT f.rank FROM source_trust f WHERE f.order_name = 'oracle' AND f.scope = 'field' AND f.key = a.name AND f.source = a.source), 999)
              ELSE COALESCE((SELECT d.rank FROM source_trust d WHERE d.order_name = 'oracle' AND d.scope = 'default' AND d.source = a.source), 999)
         END AS r_oracle
    FROM vehicle_attributes a
    LEFT JOIN source_trust t ON t.order_name = 'vin-central' AND t.scope = 'field_kind' AND t.key = a.field_kind AND t.source = a.source
   WHERE a.value IS NOT NULL AND a.value <> ''
), pick AS (
  SELECT vin, name,
         (array_agg(source ORDER BY r_central, source, id))[1] AS s_central,
         (array_agg(source ORDER BY r_oracle,  source, id))[1] AS s_oracle,
         lower(btrim((array_agg(value ORDER BY r_central, source, id))[1])) AS v_central,
         lower(btrim((array_agg(value ORDER BY r_oracle,  source, id))[1])) AS v_oracle
    FROM c GROUP BY vin, name
)
SELECT 'trust_diff_total_source_differs', count(*) FILTER (WHERE s_central <> s_oracle) FROM pick;
