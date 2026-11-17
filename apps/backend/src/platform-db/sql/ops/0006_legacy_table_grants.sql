-- ops/0006_legacy_table_grants.sql (P1.1)
-- Table-level privileges of the platform roles on the EXISTING (legacy, vin-owned) tables. Nothing is granted by default, so
-- vin_models can read no legacy table at all (the Python API reads public VIEWS, granted one by one by P1.2) and vin_batch reads
-- only what the batch jobs need today:
--   SELECT on the lot tables  copart_lots, iaai_lots, myauto_listings
--   SELECT, INSERT, UPDATE, DELETE on the seven dealers tables (the dealers exporter keeps running as the owner 'vin' until P6.1,
--   see plan section 5; this grant is for the P6.1 end state and for read-back)
-- Never granted to vin_models or vin_batch: users, spend_events, ai_assessments, ai_translations, assessment_feedback,
-- assessment_reviews, carfax_reports, vin_lookups, app_settings, gathering_jobs, scrape_jobs, discovery_candidates, ...
-- The function is re-runnable: the dealers exporter creates its tables on first run, so run SELECT ops.apply_legacy_grants()
-- (as vin_core) after a new dealers table appears. Tables that do not exist yet are skipped, not an error.
CREATE OR REPLACE FUNCTION ops.apply_legacy_grants() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  t text;
  n integer := 0;
BEGIN
  FOREACH t IN ARRAY ARRAY['copart_lots', 'iaai_lots', 'myauto_listings'] LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO vin_batch', t);
      n := n + 1;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['dealer_briefs', 'dealer_lot_recommendations', 'dealer_profiles', 'dealer_recommendations',
                           'dealer_segments', 'recsys_eval', 'unit_ratings'] LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO vin_batch', t);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION ops.apply_legacy_grants() FROM PUBLIC;
SELECT ops.apply_legacy_grants();
