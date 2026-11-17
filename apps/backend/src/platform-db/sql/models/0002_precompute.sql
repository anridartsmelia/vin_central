-- models/0002_precompute.sql (P1.1)
-- Precomputed, snapshot-tagged results (plan section 4, class 2): "The API reads rows. A miss enqueues a job, it never computes
-- inline." Every table is keyed by snapshot_set_id, so a promotion switches every reader at once and an old set can be pruned
-- with one DELETE (ON DELETE CASCADE). Written by the batch workers (vin_batch), read by the Python API (vin_models).
-- The columns are the stable keys; everything model-specific lives in a jsonb payload so P3.4 can evolve it without DDL.

-- One row per unit (model x generation) of a set.
CREATE TABLE IF NOT EXISTS models.unit_catalog (
  snapshot_set_id bigint  NOT NULL REFERENCES models.snapshot_set (id) ON DELETE CASCADE,
  unit_key        text    NOT NULL,
  make            text,
  model           text,
  generation      text,
  label           text,
  first_year      integer,
  last_year       integer,
  n_rows          integer,
  attrs           jsonb   NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (snapshot_set_id, unit_key)
);
COMMENT ON TABLE models.unit_catalog IS 'The units (model x generation) of a snapshot set.';
CREATE INDEX IF NOT EXISTS unit_catalog_make_model ON models.unit_catalog (snapshot_set_id, make, model);

-- Which unit a VIN belongs to in a set (the unit-match result; "unit-match fix" of the parity deltas lands here).
CREATE TABLE IF NOT EXISTS models.vehicle_unit (
  snapshot_set_id bigint      NOT NULL REFERENCES models.snapshot_set (id) ON DELETE CASCADE,
  vin             text        NOT NULL,
  unit_key        text,
  method          text,
  confidence      real,
  matched_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (snapshot_set_id, vin)
);
COMMENT ON TABLE models.vehicle_unit IS 'VIN -> unit in a set. vin is stored exactly as in vehicles.vin (already upper case).';
CREATE INDEX IF NOT EXISTS vehicle_unit_unit ON models.vehicle_unit (snapshot_set_id, unit_key);

-- Per-unit outlook, duration, pressure and forward numbers: one row per (unit, target, as_of, horizon).
CREATE TABLE IF NOT EXISTS models.unit_forecast (
  snapshot_set_id bigint      NOT NULL REFERENCES models.snapshot_set (id) ON DELETE CASCADE,
  unit_key        text        NOT NULL,
  target          text        NOT NULL,
  as_of           date        NOT NULL,
  horizon_months  smallint    NOT NULL DEFAULT 0,
  point           numeric,
  lo              numeric,
  hi              numeric,
  method          text,
  payload         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (snapshot_set_id, unit_key, target, as_of, horizon_months)
);
COMMENT ON TABLE  models.unit_forecast IS 'Per-unit forecasts. target says what is forecast (price, volume, duration, pressure, ...).';
COMMENT ON COLUMN models.unit_forecast.as_of IS 'The explicit as_of date the numbers are valid for (parity requires one on every read).';
CREATE INDEX IF NOT EXISTS unit_forecast_target ON models.unit_forecast (snapshot_set_id, target, as_of);

-- Emerging-trend list and matrix.
CREATE TABLE IF NOT EXISTS models.emerging (
  snapshot_set_id bigint      NOT NULL REFERENCES models.snapshot_set (id) ON DELETE CASCADE,
  view            text        NOT NULL DEFAULT 'list' CHECK (view IN ('list', 'matrix')),
  as_of           date        NOT NULL,
  unit_key        text        NOT NULL,
  rank            integer,
  score           numeric,
  payload         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (snapshot_set_id, view, as_of, unit_key)
);
COMMENT ON TABLE models.emerging IS 'Emerging detector output per set: the ranked list and the matrix.';
CREATE INDEX IF NOT EXISTS emerging_rank ON models.emerging (snapshot_set_id, view, as_of, rank);

-- Outcomes tracker tables (outcomes --write-policy and friends), keyed by tag and key.
CREATE TABLE IF NOT EXISTS models.outcomes (
  snapshot_set_id bigint      NOT NULL REFERENCES models.snapshot_set (id) ON DELETE CASCADE,
  tag             text        NOT NULL,
  key             text        NOT NULL,
  as_of           date,
  value           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (snapshot_set_id, tag, key)
);
COMMENT ON TABLE models.outcomes IS 'Outcome tables and the market policy per set (tag = table name, key = row key).';
CREATE INDEX IF NOT EXISTS outcomes_tag ON models.outcomes (snapshot_set_id, tag);

-- Leaderboards: one row per (target, approach, metric).
CREATE TABLE IF NOT EXISTS models.leaderboard_summary (
  snapshot_set_id bigint      NOT NULL REFERENCES models.snapshot_set (id) ON DELETE CASCADE,
  target          text        NOT NULL,
  approach        text        NOT NULL,
  metric          text        NOT NULL,
  rank            integer,
  value           numeric,
  n               integer,
  is_champion     boolean     NOT NULL DEFAULT false,
  payload         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (snapshot_set_id, target, approach, metric)
);
COMMENT ON TABLE models.leaderboard_summary IS 'Backtest leaderboard per set; is_champion marks the champion approach of a target.';
CREATE INDEX IF NOT EXISTS leaderboard_rank ON models.leaderboard_summary (snapshot_set_id, target, metric, rank);
