-- ops/0400_expertise.sql (the expertise app: apps/backend/src/expertise, apps/expertise-web)
-- Number range ops 0400-0409 (the expertise app). Additive and re-executable on its own.
--
-- ops.expertise_check     one AI expertise of one VIN, answered in Georgian by the model itself: the collection state, the first
--                         answer (guarantee and doll from the history), the photo answer, the photos used, tokens and cost.
--                         At most one check per VIN that is not 'error': a VIN is bought once. A check that ended in 'error' never
--                         produced an answer, so a new search may start a new one.
-- ops.expertise_view      who opened which check, and when (the search history of the app).
-- ops.expertise_feedback  one answer per user per check: the items the user marked wrong, each with an optional comment. An item
--                         that is not listed was left unchecked, which means the user considers it correct.
-- Written and read by the Nest API (vin_core) only; nothing is granted to the Python or batch roles.
CREATE TABLE IF NOT EXISTS ops.expertise_check (
  id               bigserial   PRIMARY KEY,
  vin              text        NOT NULL CHECK (vin ~ '^[A-Z0-9]{6,17}$'),
  status           text        NOT NULL DEFAULT 'collecting'
                               CHECK (status IN ('collecting', 'assessing', 'photos', 'done', 'error')),
  vehicle          text,
  guarantee        jsonb,
  damage           jsonb,
  photo_urls       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  photos_note      text,
  error            text,
  model            text,
  prompt_sha       text,
  input_tokens     integer     NOT NULL DEFAULT 0,
  output_tokens    integer     NOT NULL DEFAULT 0,
  cost_cents       integer     NOT NULL DEFAULT 0,
  requested_by     integer     NOT NULL,
  requested_email  text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  first_answer_at  timestamptz,
  finished_at      timestamptz
);
COMMENT ON TABLE ops.expertise_check IS 'Expertise app: one Georgian AI expertise per VIN (collection, first answer, photo answer, cost).';
CREATE UNIQUE INDEX IF NOT EXISTS expertise_check_one_per_vin ON ops.expertise_check (vin) WHERE status <> 'error';
CREATE INDEX IF NOT EXISTS expertise_check_vin_idx ON ops.expertise_check (vin, id DESC);
CREATE INDEX IF NOT EXISTS expertise_check_open_idx ON ops.expertise_check (status)
  WHERE status IN ('collecting', 'assessing', 'photos');

CREATE TABLE IF NOT EXISTS ops.expertise_view (
  user_id   integer     NOT NULL,
  check_id  bigint      NOT NULL REFERENCES ops.expertise_check (id) ON DELETE CASCADE,
  first_at  timestamptz NOT NULL DEFAULT now(),
  last_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, check_id)
);
COMMENT ON TABLE ops.expertise_view IS 'Expertise app: which user opened which check (the search history).';
CREATE INDEX IF NOT EXISTS expertise_view_user_idx ON ops.expertise_view (user_id, last_at DESC);

CREATE TABLE IF NOT EXISTS ops.expertise_feedback (
  check_id    bigint      NOT NULL REFERENCES ops.expertise_check (id) ON DELETE CASCADE,
  user_id     integer     NOT NULL,
  user_email  text        NOT NULL,
  wrong       jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(wrong) = 'array'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (check_id, user_id)
);
COMMENT ON TABLE ops.expertise_feedback IS 'Expertise app: the items a user marked wrong on a check (unlisted items count as correct).';

REVOKE ALL ON ops.expertise_check, ops.expertise_view, ops.expertise_feedback FROM PUBLIC;

-- Written LAST.
INSERT INTO ops.contract (name, version, description)
VALUES ('expertise', 1, 'ops.expertise_check, ops.expertise_view, ops.expertise_feedback')
ON CONFLICT (name) DO UPDATE
   SET version = GREATEST(ops.contract.version, EXCLUDED.version), description = EXCLUDED.description,
       updated_at = now(), updated_by = session_user
 WHERE ops.contract.version < EXCLUDED.version OR ops.contract.description IS DISTINCT FROM EXCLUDED.description;
