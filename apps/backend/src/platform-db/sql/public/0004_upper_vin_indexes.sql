-- no-transaction
-- public/0004_upper_vin_indexes.sql (P1.2)
-- Expression indexes for the lookups that still say  WHERE upper(vin) = upper($1)  (the VIN Oracle's sources.py, until P2.7 deletes it;
-- 0 of 7,931 vehicles.vin differ from upper(vin) today, so the answers are the same, but without an index every such lookup scans the
-- table). New code uses  WHERE vin = $1  on the views (the existing vin indexes). The plain indexes stay: nothing is dropped.
--   vehicles            (upper(vin))
--   vehicle_attributes  (upper(vin), name, source)        matches  ORDER BY name, source
--   copart_lots         (upper(vin), imported_at DESC)    matches  ORDER BY imported_at DESC LIMIT 1
--   iaai_lots           (upper(vin), imported_at DESC)
-- CREATE INDEX CONCURRENTLY does not block writers; this file runs outside a transaction, one statement at a time, under the
-- migration advisory lock, and IF NOT EXISTS makes a retry after an interrupted build safe (the runner warns about an INVALID leftover).
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_vehicles_upper_vin ON public.vehicles (upper(vin));
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_vehicle_attributes_upper_vin ON public.vehicle_attributes (upper(vin), name, source);
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_copart_lots_upper_vin ON public.copart_lots (upper(vin), imported_at DESC);
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_iaai_lots_upper_vin ON public.iaai_lots (upper(vin), imported_at DESC);
