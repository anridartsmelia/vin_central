-- models/0003_estimate_cache.sql (P1.1)
-- Per-car answers (plan section 4, class 3): key K = sha(profile fields, repair, mileage, snapshot_set_id, FIT_VERSION). A hit
-- answers 200 at once; a miss calls ops.enqueue(kind='price.estimate', queue='estimate', dedupe_key=K) and the estimate worker
-- (role vin_models) writes the row. Written by vin_models and vin_batch (the stage warm job), read by vin_models.
CREATE TABLE IF NOT EXISTS models.estimate_cache (
  cache_key       text        PRIMARY KEY CHECK (cache_key ~ '^[0-9a-f]{16,128}$'),
  snapshot_set_id bigint      NOT NULL REFERENCES models.snapshot_set (id) ON DELETE CASCADE,
  fit_version     text        NOT NULL,
  request         jsonb       NOT NULL,
  response        jsonb       NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz,
  hit_count       integer     NOT NULL DEFAULT 0,
  last_hit_at     timestamptz
);
COMMENT ON TABLE models.estimate_cache IS 'Per-car estimate answers keyed by K. The key already contains snapshot_set_id and FIT_VERSION, so a promotion never serves a stale answer.';
CREATE INDEX IF NOT EXISTS estimate_cache_set     ON models.estimate_cache (snapshot_set_id);
CREATE INDEX IF NOT EXISTS estimate_cache_expires ON models.estimate_cache (expires_at) WHERE expires_at IS NOT NULL;
