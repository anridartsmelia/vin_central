-- public/0001_source_trust.sql (P1.2)
-- ONE place for "who do we believe about what". Pure addition: a new small table, two views, no change to any existing object.
--
-- Three trust orders exist in the code today:
--   vin-central  apps/backend/src/provenance/attribute-priority.ts   one list per FIELD KIND (specs, market, history, other).
--                It is what writes the headline columns of public.vehicles, so it is the order IN FORCE and the one the profile view
--                (public.v_vehicle_profile_v1) uses.
--   oracle       vin-oracle backend/vinoracle/resolve.py  TRUST + DEFAULT_ORDER   one list per FIELD NAME. Kept here only so the
--                differences are explicit and queryable (public.v_source_trust_diff_v1); P2.7 dissolves the Oracle.
--   lab          vin-demand-lab estimate.TRUST: a copy of the Oracle order without secondary_damage; not seeded (it is a duplicate).
-- Rank 1 = most trusted. A source that is not listed ranks 999 (last), exactly like sourceRank() in attribute-priority.ts.
-- Re-executable: the seed uses ON CONFLICT DO NOTHING. A change of an order is a NEW migration file that updates the rows.
--
-- The table keeps a primary key because it is NEW and tiny; the "no unique constraint" rule of P1.2 is about the existing tables.
-- The base table is granted to nobody (the isolation test requires vin_models to be denied on every base table in public); the
-- roles read the views, which the next lines grant.
CREATE TABLE IF NOT EXISTS public.source_trust (
  order_name text    NOT NULL,
  scope      text    NOT NULL,
  key        text    NOT NULL,
  rank       integer NOT NULL,
  source     text    NOT NULL,
  field_kind text,
  origin     text    NOT NULL,
  CONSTRAINT source_trust_pkey PRIMARY KEY (order_name, scope, key, source),
  CONSTRAINT source_trust_scope_chk CHECK (scope IN ('field_kind', 'field', 'default')),
  CONSTRAINT source_trust_rank_chk CHECK (rank >= 1)
);

COMMENT ON TABLE public.source_trust IS 'Source trust orders. order_name vin-central (in force, from attribute-priority.ts, scope field_kind) and oracle (VIN Oracle resolve.py, scope field and default, comparison only). rank 1 = most trusted; an unlisted source ranks 999. P1.2.';
COMMENT ON COLUMN public.source_trust.scope IS 'field_kind: key is specs, market, history or other. field: key is an attribute name. default: key is *, the order for any name not listed.';
COMMENT ON COLUMN public.source_trust.field_kind IS 'For scope field: the field_kind the attribute rows of that name carry in vehicle_attributes (verified by the P1.2 check).';

-- vin-central: attribute-priority.ts PRIORITY, one row per (kind, source), rank = index + 1
INSERT INTO public.source_trust (order_name, scope, key, rank, source, origin)
SELECT 'vin-central', 'field_kind', k.kind, s.ord, s.source, 'apps/backend/src/provenance/attribute-priority.ts PRIORITY'
  FROM (VALUES
         ('specs',   ARRAY['nhtsa', 'apiauctions', 'copart', 'iaai', 'autohelperbot', 'autoastat', 'autocheck']),
         ('market',  ARRAY['apiauctions', 'copart', 'iaai', 'autohelperbot', 'autoastat', 'autocheck']),
         ('history', ARRAY['carfax', 'autocheck']),
         ('other',   ARRAY['nhtsa', 'apiauctions', 'copart', 'iaai', 'autohelperbot', 'carfax'])
       ) AS k (kind, sources)
 CROSS JOIN LATERAL unnest(k.sources) WITH ORDINALITY AS s (source, ord)
ON CONFLICT DO NOTHING;

-- oracle: resolve.py TRUST, one row per (field, source); field_kind is what vehicle_attributes carries for that name
INSERT INTO public.source_trust (order_name, scope, key, rank, source, field_kind, origin)
SELECT 'oracle', 'field', f.field, s.ord, s.source, f.kind, 'vin-oracle backend/vinoracle/resolve.py TRUST'
  FROM (VALUES
         ('year',             'specs',  ARRAY['nhtsa', 'apiauctions', 'copart', 'iaai', 'autohelperbot']),
         ('make',             'specs',  ARRAY['nhtsa', 'apiauctions', 'copart', 'iaai', 'autohelperbot']),
         ('model',            'specs',  ARRAY['nhtsa', 'apiauctions', 'copart', 'iaai', 'autohelperbot']),
         ('fuel',             'specs',  ARRAY['nhtsa', 'apiauctions', 'iaai', 'autohelperbot']),
         ('body',             'specs',  ARRAY['nhtsa', 'apiauctions', 'autohelperbot']),
         ('displacement',     'specs',  ARRAY['nhtsa']),
         ('drive',            'specs',  ARRAY['nhtsa']),
         ('transmission',     'specs',  ARRAY['nhtsa', 'autohelperbot']),
         ('mileage',          'market', ARRAY['copart', 'iaai', 'apiauctions', 'autohelperbot']),
         ('primary_damage',   'market', ARRAY['copart', 'iaai', 'apiauctions', 'autohelperbot']),
         ('secondary_damage', 'market', ARRAY['copart', 'iaai', 'apiauctions', 'autohelperbot']),
         ('title',            'market', ARRAY['copart', 'iaai', 'apiauctions']),
         ('current_bid',      'market', ARRAY['copart', 'apiauctions']),
         ('market_value',     'market', ARRAY['apiauctions', 'copart', 'autohelperbot']),
         ('cost_of_repair',   'market', ARRAY['autohelperbot']),
         ('location',         'market', ARRAY['copart', 'iaai', 'apiauctions']),
         ('sale_date',        'market', ARRAY['copart', 'iaai', 'autohelperbot'])
       ) AS f (field, kind, sources)
 CROSS JOIN LATERAL unnest(f.sources) WITH ORDINALITY AS s (source, ord)
ON CONFLICT DO NOTHING;

-- oracle: DEFAULT_ORDER, for every name that is not in TRUST
INSERT INTO public.source_trust (order_name, scope, key, rank, source, origin)
SELECT 'oracle', 'default', '*', s.ord, s.source, 'vin-oracle backend/vinoracle/resolve.py DEFAULT_ORDER'
  FROM unnest(ARRAY['nhtsa', 'copart', 'iaai', 'apiauctions', 'autohelperbot', 'carfax']) WITH ORDINALITY AS s (source, ord)
ON CONFLICT DO NOTHING;

-- what the service roles read (they have no privilege on the base table)
CREATE OR REPLACE VIEW public.v_source_trust_v1 AS
  SELECT order_name, scope, key, rank, source, field_kind, origin
    FROM public.source_trust;
COMMENT ON VIEW public.v_source_trust_v1 IS 'The trust orders of public.source_trust (read-only view for the service roles). Contract public v1.';

-- The Oracle order against the order in force, one row per Oracle field. identical: the same list. same_relative_order: the sources
-- both lists name appear in the same relative order. oracle_only / central_only: sources only one of the two lists names (the
-- other ranks them 999). A pick can differ for a VIN only where one of these is false or non-empty.
CREATE OR REPLACE VIEW public.v_source_trust_diff_v1 AS
  WITH o AS (
    SELECT key AS field, max(field_kind) AS field_kind, array_agg(source ORDER BY rank) AS oracle_order
      FROM public.source_trust
     WHERE order_name = 'oracle' AND scope = 'field'
     GROUP BY key
  ), c AS (
    SELECT key AS field_kind, array_agg(source ORDER BY rank) AS central_order
      FROM public.source_trust
     WHERE order_name = 'vin-central' AND scope = 'field_kind'
     GROUP BY key
  )
  SELECT o.field,
         o.field_kind,
         o.oracle_order,
         c.central_order,
         (o.oracle_order = c.central_order) AS identical,
         COALESCE((SELECT array_agg(u.s ORDER BY u.n) FROM unnest(o.oracle_order) WITH ORDINALITY AS u (s, n) WHERE u.s = ANY (c.central_order)), ARRAY[]::text[])
           = COALESCE((SELECT array_agg(u.s ORDER BY u.n) FROM unnest(c.central_order) WITH ORDINALITY AS u (s, n) WHERE u.s = ANY (o.oracle_order)), ARRAY[]::text[])
           AS same_relative_order,
         COALESCE((SELECT array_agg(u.s ORDER BY u.n) FROM unnest(o.oracle_order) WITH ORDINALITY AS u (s, n) WHERE NOT (u.s = ANY (c.central_order))), ARRAY[]::text[]) AS oracle_only,
         COALESCE((SELECT array_agg(u.s ORDER BY u.n) FROM unnest(c.central_order) WITH ORDINALITY AS u (s, n) WHERE NOT (u.s = ANY (o.oracle_order))), ARRAY[]::text[]) AS central_only
    FROM o
    LEFT JOIN c ON c.field_kind = o.field_kind;
COMMENT ON VIEW public.v_source_trust_diff_v1 IS 'Per Oracle field: the Oracle trust order against the order in force (vin-central, by field kind). Contract public v1.';

GRANT SELECT ON public.v_source_trust_v1, public.v_source_trust_diff_v1 TO vin_models, vin_batch;
