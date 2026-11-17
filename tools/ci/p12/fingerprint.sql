-- tools/ci/p12/fingerprint.sql (P1.2) - one line per object of the public contract, with a hash of its definition and ACL.
-- Two runs that print the same lines mean "re-running the migrations changed nothing". READ ONLY.
SELECT 'view ' || c.relname, md5(pg_get_viewdef(c.oid, true) || coalesce(c.relacl::text, '') || pg_get_userbyid(c.relowner) || coalesce(obj_description(c.oid, 'pg_class'), ''))
  FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' AND c.relname IN ('v_vehicle_profile_v1', 'v_lots', 'v_open_lots', 'v_source_trust_v1', 'v_source_trust_diff_v1')
UNION ALL
SELECT 'function ' || p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, ''))
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('copart_sale_at', 'iaai_auction_at')
UNION ALL
SELECT 'index ' || indexname, md5(indexdef) FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'ix\_%\_upper\_vin'
UNION ALL
SELECT 'table source_trust', md5(coalesce(string_agg(order_name || '|' || scope || '|' || key || '|' || rank || '|' || source || '|' || coalesce(field_kind, '') || '|' || origin, E'\n' ORDER BY order_name, scope, key, rank), '')
                              || (SELECT coalesce(relacl::text, '') FROM pg_class WHERE oid = 'public.source_trust'::regclass))
  FROM public.source_trust
UNION ALL
SELECT 'contract public', version::text || '|' || description FROM ops.contract WHERE name = 'public'
UNION ALL
SELECT 'ledger public', count(*)::text || '|' || md5(string_agg(id || sha256, ',' ORDER BY id)) FROM ops.schema_migrations WHERE "schema" = 'public' AND kind <> 'baseline'
ORDER BY 1;
