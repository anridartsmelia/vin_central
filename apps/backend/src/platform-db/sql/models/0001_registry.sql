-- models/0001_registry.sql (P1.1)
-- The model registry (plan section 5, "Files, snapshots and the model registry"): every data directory and every fit pickle is a
-- row with a sha256; models.snapshot_set ties derived panels, price results and dealers to the SAME rows; models.pointer holds the
-- 'serving' and 'previous' sets. Written by P1.3 (adopt.py, promote(), rollback()) as role vin_batch; read by vin_models.
-- DDL only through the Nest runner (owner vin_core). Foreign keys exist ONLY between these new tables.

-- One immutable, completed directory (or file set) of the data root: warehouse/<id>, central/<id>, derived/<id>, dealers/<id>,
-- reference/<sha>, checkpoints/<set>, snapshots/..., and the results/models fit directories.
CREATE TABLE IF NOT EXISTS models.snapshot (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          text        NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{1,31}$'),
  label         text        NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  rel_path      text        NOT NULL CHECK (length(rel_path) BETWEEN 1 AND 500 AND rel_path !~ '^/' AND rel_path !~ '(^|/)\.\.(/|$)'),
  sha256        text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  n_files       integer     NOT NULL DEFAULT 0 CHECK (n_files >= 0),
  bytes         bigint      NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  row_signature text,
  manifest      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  data_date     date,
  status        text        NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'partial', 'retired')),
  created_at    timestamptz,
  registered_at timestamptz NOT NULL DEFAULT now(),
  registered_by text        NOT NULL DEFAULT session_user,
  UNIQUE (kind, label)
);
COMMENT ON TABLE  models.snapshot IS 'A registered, immutable directory of the data root with a tree sha256. rel_path is relative to DATA_ROOT.';
COMMENT ON COLUMN models.snapshot.sha256 IS 'sha256 over the sorted (relative path, file sha256) list of the directory (computed by the adopt tool).';
COMMENT ON COLUMN models.snapshot.created_at IS 'When the directory was produced (from its manifest), not when it was registered.';
CREATE INDEX IF NOT EXISTS snapshot_kind_label ON models.snapshot (kind, label DESC);

-- The missing identity: which warehouse, central and derived directories and which reference hash belong together.
CREATE TABLE IF NOT EXISTS models.snapshot_set (
  id             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  warehouse_id   bigint      REFERENCES models.snapshot (id),
  central_id     bigint      REFERENCES models.snapshot (id),
  derived_id     bigint      REFERENCES models.snapshot (id),
  reference_hash text        CHECK (reference_hash IS NULL OR reference_hash ~ '^[0-9a-f]{16,128}$'),
  status         text        NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'serving', 'retired', 'rejected')),
  assertions     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     text        NOT NULL DEFAULT session_user,
  promoted_at    timestamptz,
  UNIQUE NULLS NOT DISTINCT (warehouse_id, central_id, derived_id, reference_hash)
);
COMMENT ON TABLE  models.snapshot_set IS 'One consistent set of data directories. Every number-bearing response carries its id.';
COMMENT ON COLUMN models.snapshot_set.assertions IS 'Result of the promote gates (freshness, row-count sanity, golden assertions) as JSON.';
COMMENT ON COLUMN models.snapshot_set.central_id IS 'The vincentral (central/) directory of the set.';
CREATE INDEX IF NOT EXISTS snapshot_set_status ON models.snapshot_set (status, id DESC);

-- 'serving' and 'previous'. promote() flips the pointer in ONE transaction; the trigger sends NOTIFY serving_changed at commit,
-- which the Python API listens to (hot swap, plan section 4e).
CREATE TABLE IF NOT EXISTS models.pointer (
  name            text        PRIMARY KEY CHECK (name IN ('serving', 'previous')),
  snapshot_set_id bigint      NOT NULL REFERENCES models.snapshot_set (id),
  note            text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text        NOT NULL DEFAULT session_user
);
COMMENT ON TABLE models.pointer IS 'The serving and previous snapshot_set. Flip in one transaction; NOTIFY serving_changed is sent by trigger at commit.';

CREATE OR REPLACE FUNCTION models.pointer_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('serving_changed', jsonb_build_object('name', NEW.name, 'snapshot_set_id', NEW.snapshot_set_id)::text);
  RETURN NEW;
END
$$;
CREATE OR REPLACE TRIGGER pointer_changed AFTER INSERT OR UPDATE ON models.pointer
  FOR EACH ROW EXECUTE FUNCTION models.pointer_notify();

-- One fit pickle (models/<target>/<approach>/<fit_key>.pkl and its .sha256), loaded only from registry-listed paths.
CREATE TABLE IF NOT EXISTS models.model_version (
  id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  target           text        NOT NULL,
  approach         text        NOT NULL,
  fit_key          text        NOT NULL,
  rel_path         text        NOT NULL CHECK (length(rel_path) BETWEEN 1 AND 500 AND rel_path !~ '^/' AND rel_path !~ '(^|/)\.\.(/|$)'),
  sha256           text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes            bigint      CHECK (bytes IS NULL OR bytes >= 0),
  snapshot_set_id  bigint      REFERENCES models.snapshot_set (id),
  fit_version      text,
  library_versions jsonb       NOT NULL DEFAULT '{}'::jsonb,
  metrics          jsonb,
  is_champion      boolean     NOT NULL DEFAULT false,
  status           text        NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'verified', 'retired')),
  created_at       timestamptz,
  registered_at    timestamptz NOT NULL DEFAULT now(),
  registered_by    text        NOT NULL DEFAULT session_user,
  UNIQUE (target, approach, fit_key)
);
COMMENT ON TABLE models.model_version IS 'A registered fit pickle with its sha256. is_champion marks the champion of its target.';
CREATE INDEX IF NOT EXISTS model_version_target ON models.model_version (target, approach);
CREATE INDEX IF NOT EXISTS model_version_champion ON models.model_version (target) WHERE is_champion;
CREATE INDEX IF NOT EXISTS model_version_set ON models.model_version (snapshot_set_id) WHERE snapshot_set_id IS NOT NULL;

-- One auditable run (training, backtest, freeze, derive step, promotion) and its events (what progress.jsonl held).
CREATE TABLE IF NOT EXISTS models.run (
  id              bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind            text        NOT NULL CHECK (length(kind) BETWEEN 1 AND 80),
  label           text,
  status          text        NOT NULL DEFAULT 'running' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  job_id          bigint,
  snapshot_set_id bigint      REFERENCES models.snapshot_set (id),
  params          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  summary         jsonb,
  host            text,
  pid             integer,
  git_sha         text,
  created_by      text        NOT NULL DEFAULT session_user,
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE  models.run IS 'One auditable run. job_id is the ops.job that started it (no foreign key: jobs are pruned on their own schedule).';
CREATE INDEX IF NOT EXISTS run_kind_started ON models.run (kind, started_at DESC);
CREATE INDEX IF NOT EXISTS run_status ON models.run (status, started_at DESC);
CREATE INDEX IF NOT EXISTS run_job ON models.run (job_id) WHERE job_id IS NOT NULL;
CREATE OR REPLACE TRIGGER run_touch BEFORE UPDATE ON models.run FOR EACH ROW EXECUTE FUNCTION ops.touch_updated_at();

CREATE TABLE IF NOT EXISTS models.run_event (
  id         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id     bigint      NOT NULL REFERENCES models.run (id) ON DELETE CASCADE,
  at         timestamptz NOT NULL DEFAULT now(),
  level      text        NOT NULL DEFAULT 'info' CHECK (level IN ('debug', 'info', 'warn', 'error')),
  event      text        NOT NULL,
  data       jsonb,
  src        text,
  src_offset bigint
);
COMMENT ON TABLE  models.run_event IS 'Events of a run. Retention 30 days (P2.4).';
COMMENT ON COLUMN models.run_event.src IS 'Origin file of an ingested event (the tailer: progress.jsonl) with src_offset = byte offset, so a restarted tailer never duplicates a line.';
CREATE INDEX IF NOT EXISTS run_event_run ON models.run_event (run_id, id);
CREATE INDEX IF NOT EXISTS run_event_at  ON models.run_event (at);
CREATE UNIQUE INDEX IF NOT EXISTS run_event_src ON models.run_event (run_id, src, src_offset) WHERE src IS NOT NULL;
