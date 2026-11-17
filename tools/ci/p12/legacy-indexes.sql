-- tools/ci/p12/legacy-indexes.sql (P1.2) - every index and constraint of the four core tables: what P1.2 may add to is exactly this list.
SELECT 'index ' || tablename || ' ' || indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('vehicles', 'vehicle_attributes', 'copart_lots', 'iaai_lots')
UNION ALL
SELECT 'constraint ' || conrelid::regclass::text || ' ' || conname || ' ' || contype::text FROM pg_constraint WHERE conrelid IN ('vehicles'::regclass, 'vehicle_attributes'::regclass, 'copart_lots'::regclass, 'iaai_lots'::regclass)
ORDER BY 1;
