-- public/0003_views.sql (P1.2)
-- The read contract of the core data. Three views, owner vin_core, granted one by one to vin_models and vin_batch (these roles have
-- no privilege on any base table in public, plan section 5). Nothing here changes a table.
--
--   v_vehicle_profile_v1   one row per vehicle: the stored vehicles row, plus EVERY attribute with the claim chosen by the trust order
--                          in force (public.source_trust, order vin-central) and all claims with source, rank and observed_at.
--                          Look up with   WHERE vin = $1   (the primary key of vehicles and the vin index of vehicle_attributes are used).
--   v_lots                 every Copart and IAAI lot, one row per lot, columns normalised, the auction time parsed from the printed text,
--                          is_open = the auction time is known and not yet past.  WHERE vin = $1 uses the vin indexes of the lot tables.
--   v_open_lots            v_lots where is_open.
--
-- Time: vehicle_attributes.observed_at, vehicles.first_seen/last_updated and the lot imported_at are timestamps WITHOUT time zone
-- that the services write in UTC (the host runs in UTC); the views state that: they return timestamptz, read as UTC.
-- observed_at is the time of the last CHANGE of that attribute row (TypeORM UpdateDateColumn on save), and imported_at is the time the
-- lot row was first created: neither is "last seen". Both can only understate how fresh a value is, never overstate it.

CREATE OR REPLACE VIEW public.v_vehicle_profile_v1 AS
  SELECT v.vin,
         v.year,
         v.make,
         v.model,
         v.mileage,
         v.primary_damage,
         v.market_value,
         v.gathering_status,
         (v.first_seen   AT TIME ZONE 'UTC') AS first_seen,
         (v.last_updated AT TIME ZONE 'UTC') AS last_updated,
         COALESCE(p.fields, '{}'::jsonb)     AS fields,
         COALESCE(p.n_fields, 0)             AS n_fields,
         COALESCE(p.n_claims, 0)             AS n_claims,
         p.last_observed_at
    FROM public.vehicles v
    LEFT JOIN LATERAL (
      SELECT jsonb_object_agg(g.name, jsonb_build_object(
                                        'name',        g.name,
                                        'value',       g.pick -> 'value',
                                        'unit',        g.pick -> 'unit',
                                        'source',      g.pick -> 'source',
                                        'field_kind',  g.pick -> 'field_kind',
                                        'observed_at', g.pick -> 'observed_at',
                                        'disputed',    g.n_distinct > 1,
                                        'claims',      g.claims) ORDER BY g.name) AS fields,
             count(*)::integer                                                     AS n_fields,
             sum(g.n_claims)::integer                                              AS n_claims,
             max(g.last_observed)                                                  AS last_observed_at
        FROM (
          SELECT c.name,
                 count(*)                                                                                     AS n_claims,
                 max(c.observed)                                                                              AS last_observed,
                 (jsonb_agg(c.claim ORDER BY c.rnk, c.source, c.id) FILTER (WHERE c.value IS NOT NULL AND c.value <> '')) -> 0 AS pick,
                 jsonb_agg(c.claim ORDER BY c.rnk, c.source, c.id)                                            AS claims,
                 count(DISTINCT lower(btrim(c.value))) FILTER (WHERE c.value IS NOT NULL AND c.value <> '')   AS n_distinct
            FROM (
              SELECT a.id,
                     a.name,
                     a.value,
                     a.source,
                     (a.observed_at AT TIME ZONE 'UTC') AS observed,
                     COALESCE(t.rank, 999)              AS rnk,
                     jsonb_build_object(
                       'source',      a.source,
                       'value',       a.value,
                       'unit',        a.unit,
                       'field_kind',  a.field_kind,
                       'rank',        COALESCE(t.rank, 999),
                       'observed_at', (a.observed_at AT TIME ZONE 'UTC')
                     )                                  AS claim
                FROM public.vehicle_attributes a
                LEFT JOIN public.source_trust t
                       ON t.order_name = 'vin-central' AND t.scope = 'field_kind' AND t.key = a.field_kind AND t.source = a.source
               WHERE a.vin = v.vin
            ) c
           GROUP BY c.name
        ) g
    ) p ON true;
COMMENT ON VIEW public.v_vehicle_profile_v1 IS 'One row per vehicle: the vehicles row plus every attribute as a JSON field {value, unit, source, field_kind, observed_at, disputed, claims[]} chosen by public.source_trust (order vin-central). Look up WHERE vin = $1. Contract public v1.';

CREATE OR REPLACE VIEW public.v_lots AS
  SELECT l.*,
         (l.auction_at IS NOT NULL AND l.auction_at >= now()) AS is_open
    FROM (
      SELECT 'copart'::text                                AS source,
             c.id                                          AS lot_id,
             c.vin,
             c.lot_number                                  AS lot_ref,
             c.year,
             c.make,
             c.model,
             c.damage                                      AS primary_damage,
             NULL::text                                    AS secondary_damage,
             c.title_code                                  AS title,
             c.odometer                                    AS odometer_text,
             c.current_bid                                 AS current_bid_text,
             c.est_retail_value                            AS est_retail_value_text,
             c.sale_name                                   AS location,
             c.sale_date                                   AS auction_text,
             public.copart_sale_at(c.sale_date)            AS auction_at,
             c.lot_url,
             (c.imported_at AT TIME ZONE 'UTC')            AS imported_at
        FROM public.copart_lots c
      UNION ALL
      SELECT 'iaai'::text,
             i.id,
             i.vin,
             i.stock_number,
             i.year,
             i.make,
             i.model,
             i.primary_damage,
             i.secondary_damage,
             i.title_document,
             i.odometer,
             NULL::text,
             NULL::text,
             i.branch,
             i.auction_date,
             public.iaai_auction_at(i.auction_date, i.imported_at),
             NULL::text,
             (i.imported_at AT TIME ZONE 'UTC')
        FROM public.iaai_lots i
    ) l;
COMMENT ON VIEW public.v_lots IS 'Every Copart and IAAI lot as one row, columns normalised; auction_at parsed from the printed text (NULL when not understood); is_open = auction_at known and not past. imported_at = when the row was first created. Look up WHERE vin = $1. Contract public v1.';

CREATE OR REPLACE VIEW public.v_open_lots AS
  SELECT * FROM public.v_lots WHERE is_open;
COMMENT ON VIEW public.v_open_lots IS 'public.v_lots restricted to lots whose auction time is known and not yet past (evaluated at query time). Contract public v1.';

GRANT SELECT ON public.v_vehicle_profile_v1, public.v_lots, public.v_open_lots TO vin_models, vin_batch;
