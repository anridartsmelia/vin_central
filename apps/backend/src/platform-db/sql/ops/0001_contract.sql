-- ops/0001_contract.sql (P1.1)
-- ops.contract: the contract versions a service asserts at boot (ContractService, "Services assert the contract version they
-- need in ops.contract at boot", plan section 5). Rows are written by the LAST migration of each domain, so a version number
-- means that every object of that domain exists. Readable by the worker roles; written only by the runner.
CREATE TABLE IF NOT EXISTS ops.contract (
  name        text        PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9_]{0,39}$'),
  version     integer     NOT NULL CHECK (version >= 0),
  description text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text        NOT NULL DEFAULT session_user
);
COMMENT ON TABLE ops.contract IS 'Contract versions asserted by services at boot; bumped by the last migration of a domain (never lowered).';
GRANT SELECT ON ops.contract TO vin_models, vin_batch;
