'use strict';
/* Pure tests: no database. Needs the compiled backend (npm run build) because it loads dist/platform-db/*.js. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIST = path.join(__dirname, '..', '..', '..', 'dist', 'platform-db');
const { splitSql, skeleton } = require(path.join(DIST, 'sql-split.js'));
const { lintMigration } = require(path.join(DIST, 'lint.js'));
const { discoverMigrations, compactRanges, PreflightError } = require(path.join(DIST, 'migrator.js'));
const { compareCatalog } = require(path.join(DIST, 'introspect.js'));
const SQL_DIR = path.join(DIST, 'sql');

test('splitSql honours comments, strings, quoted identifiers and dollar bodies', () => {
  const sql = `
    -- a comment; with a semicolon
    CREATE TABLE a (x text DEFAULT 'it''s; here');   /* block; comment /* nested; */ still */
    CREATE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $body$ BEGIN PERFORM 1; RETURN 2; END $body$;
    SELECT "we;ird" FROM a WHERE x = E'a\\';b';
    DO $$ BEGIN RAISE NOTICE 'x;y'; END $$;
    SELECT $1 ;
    ;;
  `;
  const parts = splitSql(sql);
  assert.equal(parts.length, 5, JSON.stringify(parts));
  assert.match(parts[0], /CREATE TABLE a/);
  assert.match(parts[1], /PERFORM 1; RETURN 2;/);
  assert.match(parts[2], /"we;ird"/);
  assert.match(parts[3], /^DO \$\$/);
  assert.equal(parts[4], 'SELECT $1');
  assert.deepEqual(splitSql('  -- only a comment\n'), []);
  assert.deepEqual(splitSql('SELECT 1'), ['SELECT 1']);
});

test('skeleton blanks strings, comments and bodies', () => {
  assert.equal(skeleton("ALTER TABLE T DROP /* x */ COLUMN c -- y"), 'alter table t drop column c');
  assert.equal(skeleton("SELECT 'DROP TABLE x'"), "select ''");
  assert.equal(skeleton('DO $$ DROP TABLE x; $$'), 'do $$');
});

test('lint: refuses destructive and non-additive statements, accepts additive ones', () => {
  const bad = [
    ['public', 'ALTER TABLE vehicles DROP COLUMN vin'],
    ['ops', 'DROP TABLE ops.job'],
    ['ops', 'ALTER TABLE ops.job RENAME TO job2'],
    ['ops', 'ALTER TABLE ops.job RENAME COLUMN kind TO k'],
    ['models', 'ALTER TABLE models.run ALTER COLUMN kind TYPE varchar(4)'],
    ['public', 'ALTER TABLE vehicles ADD CONSTRAINT fk FOREIGN KEY (vin) REFERENCES vehicle_attributes (vin)'],
    ['public', 'CREATE UNIQUE INDEX CONCURRENTLY u ON copart_lots (vin, lot_number)'],
    ['public', 'ALTER TABLE vehicles ADD CONSTRAINT u UNIQUE (vin)'],
    ['dealers', 'ALTER TABLE x ADD COLUMN y int REFERENCES z (id)'],
    ['ops', 'TRUNCATE ops.job'],
    ['ops', 'BEGIN; SELECT 1; COMMIT'],
    ['ops', 'DROP SCHEMA ops CASCADE'],
    // review finding "the additive lint is much weaker than the reports claim": every probe the reviewer ran was accepted before
    ...['public', 'ops'].flatMap((d) => [
      [d, 'DELETE FROM vehicles'],
      [d, 'UPDATE vehicles SET make = NULL'],
      [d, 'UPDATE public.vehicles v SET make = NULL WHERE v.vin = $1'],
      [d, 'INSERT INTO vehicles (vin) VALUES (\'X\')'],
      [d, 'WITH x AS (DELETE FROM vehicles RETURNING *) SELECT count(*) FROM x'],
      [d, 'DROP INDEX uq_copart_vin_lot'],
      [d, 'DROP VIEW v_lots'],
      [d, 'DROP VIEW public.v_lots'],
      [d, 'DROP FUNCTION f()'],
      [d, 'DROP TRIGGER t ON vehicles'],
      [d, 'DROP EXTENSION pg_trgm'],
      [d, 'DROP TABLE vehicles'],
      [d, 'ALTER TABLE vehicles ALTER COLUMN make SET NOT NULL'],
      [d, 'ALTER TABLE vehicles ADD COLUMN x int NOT NULL'],
      [d, 'ALTER TABLE vehicles ADD COLUMN z int UNIQUE'],
      [d, 'ALTER TABLE vehicles ADD COLUMN z int REFERENCES vehicle_attributes (id)'],
      [d, 'ALTER TABLE vehicles ADD CONSTRAINT c CHECK (make <> \'\')'],
      [d, 'ALTER TABLE vehicles DROP make'],
      [d, 'ALTER TABLE vehicles ALTER make TYPE int'],
      [d, 'ALTER TABLE vehicles OWNER TO vin_core'],
      [d, 'ALTER TABLE vehicles DISABLE TRIGGER ALL'],
      [d, 'ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY'],
      [d, 'CREATE UNIQUE INDEX u ON vehicles (make)'],
      [d, 'CREATE TRIGGER t BEFORE INSERT ON vehicles FOR EACH ROW EXECUTE FUNCTION f()'],
      [d, 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM vin'],
      [d, 'REVOKE SELECT ON vehicles FROM vin_batch'],
      [d, 'ALTER ROLE vin PASSWORD NULL'],
      [d, 'CREATE ROLE evil LOGIN'],
      [d, 'SET ROLE vin'],
      [d, "DO $$ BEGIN EXECUTE 'DROP TABLE vehicles'; END $$"],
      [d, 'DO $$ BEGIN DELETE FROM vehicles; END $$'],
    ]),
    ['public', 'DO $$ BEGIN PERFORM 1; END $$'],
    ['dealers', 'DO $$ BEGIN PERFORM 1; END $$'],
    ['ops', 'DROP VIEW ops.v_jobs, public.v_lots'],
    ['ops', 'DROP TABLE ops.job'],
    ['models', 'DROP INDEX models.run_event_src, uq_copart_vin_lot'],
  ];
  for (const [schema, sql] of bad) assert.ok(lintMigration(schema, sql).length > 0, `${schema}: ${sql} must be refused`);
  const good = [
    ['public', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON copart_lots (upper(vin))'],
    ['public', 'CREATE OR REPLACE VIEW v AS SELECT 1'],
    ['public', 'ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS z int'],
    ['ops', 'CREATE UNIQUE INDEX IF NOT EXISTS j ON ops.job (dedupe_key) WHERE dedupe_key IS NOT NULL'],
    ['ops', 'CREATE TABLE IF NOT EXISTS ops.x (id int PRIMARY KEY, j int REFERENCES ops.job (id))'],
    ['models', 'DO $$ BEGIN PERFORM 1; END $$'],
    ['ops', "COMMENT ON TABLE ops.job IS 'we do not DROP TABLE here'"],
    // our own code objects may be replaced from the ops/models directories; our own data may be changed; legacy tables may get nullable columns
    ['ops', 'DROP VIEW IF EXISTS ops.v_old'],
    ['ops', 'DROP FUNCTION IF EXISTS ops.f(int, text)'],
    ['models', 'DROP TRIGGER IF EXISTS t ON models.run'],
    ['ops', 'DROP INDEX CONCURRENTLY IF EXISTS ops.ix_old'],
    ['ops', "UPDATE ops.job SET status = 'x' WHERE id = 1"],
    ['ops', "DELETE FROM ops.job_event WHERE at < now() - interval '30 days'"],
    ['ops', "INSERT INTO ops.contract (name, version) VALUES ('x', 1) ON CONFLICT (name) DO UPDATE SET version = EXCLUDED.version"],
    ['public', 'CREATE TABLE IF NOT EXISTS public.t (id int PRIMARY KEY, v text)'],
    ['public', "CREATE TABLE IF NOT EXISTS public.t2 (id int PRIMARY KEY, v text); INSERT INTO public.t2 (id, v) VALUES (1, 'a') ON CONFLICT (id) DO UPDATE SET v = EXCLUDED.v; UPDATE t2 SET v = 'b'"],
    ['public', 'ALTER TABLE public.t ADD COLUMN w int NOT NULL DEFAULT 0'],
    ['public', 'REVOKE ALL ON FUNCTION public.f(text) FROM PUBLIC'],
    ['public', 'REVOKE ALL ON public.t FROM PUBLIC; CREATE TABLE public.t (id int)'],
    ['public', 'ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS z int DEFAULT 0 NOT NULL'],
    ['ops', 'ALTER TABLE scrape_jobs ADD COLUMN IF NOT EXISTS queue text'],
    ['ops', 'REVOKE ALL ON ops.job FROM PUBLIC'],
    ['ops', 'CREATE OR REPLACE VIEW ops.v AS SELECT 1 AS a'],
  ];
  for (const [schema, sql] of good) assert.deepEqual(lintMigration(schema, sql), [], `${schema}: ${sql} must pass`);
});

test('lint: reviewed exceptions are a visible comment line, and nothing else switches a rule off', () => {
  const { lintAllowances } = require(path.join(DIST, 'lint.js'));
  const sql = '-- lint-allow: dml, do-block\nUPDATE vehicles SET make = upper(make) WHERE make <> upper(make)';
  assert.deepEqual(lintAllowances(sql), ['dml', 'do-block']);
  assert.deepEqual(lintMigration('public', sql), []);
  assert.deepEqual(lintMigration('public', sql.replace('dml, ', '')).length > 0, true, 'without the dml key the same statement is refused');
  assert.deepEqual(lintMigration('public', '-- lint-allow: dml\nDROP TABLE vehicles').length > 0, true, 'an exception for one rule excuses no other');
  assert.deepEqual(lintAllowances('SELECT 1'), []);
});

test('every shipped migration file passes the additive lint and is well formed', () => {
  const files = discoverMigrations(SQL_DIR);
  assert.ok(files.length >= 11, `expected at least 11 files, found ${files.length}`);
  const ids = files.map((f) => `${f.schema}/${f.id}`);
  assert.equal(new Set(ids).size, ids.length);
  for (const f of files) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(lintMigration(f.schema, f.sql), [], `${f.schema}/${f.id}`);
    assert.ok(['ops', 'models', 'public'].includes(f.schema), 'only ops, models and public files exist in this range');
    const n = Number(f.id.slice(0, 4));
    // Number ranges: ops and models 0001-0099 the base schema, public 0001-0099 the shared tables, ops 0100-0199 the scheduler and
    // sessions, ops 0200-0299 the VIN reports (first: 0200_vin_report), ops 0300-0309 the chat assistant (0300_assistant)
    assert.ok((n >= 1 && n <= 99) || (f.schema === 'ops' && n >= 100 && n <= 309), `${f.schema}/${f.id}: the number is outside the ranges the plan reserves (0001-0099, ops 0100-0199 for the scheduler and sessions, ops 0200-0299 for the VIN reports, ops 0300-0309 for the assistant)`);
  }
  console.log(`unit: ${files.length} migration files (${files.filter((f) => f.schema === 'ops').length} ops, ${files.filter((f) => f.schema === 'models').length} models), all additive`);
});

test('discoverMigrations rejects bad names, unknown directories and duplicate numbers', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p11-disc-'));
  try {
    fs.mkdirSync(path.join(tmp, 'ops'));
    fs.writeFileSync(path.join(tmp, 'ops', 'Bad Name.sql'), 'SELECT 1');
    assert.throws(() => discoverMigrations(tmp), PreflightError);
    fs.rmSync(path.join(tmp, 'ops', 'Bad Name.sql'));
    fs.writeFileSync(path.join(tmp, 'ops', '0001_a.sql'), 'SELECT 1');
    fs.writeFileSync(path.join(tmp, 'ops', '0001_b.sql'), 'SELECT 2');
    assert.throws(() => discoverMigrations(tmp), /share number 0001/);
    fs.rmSync(path.join(tmp, 'ops', '0001_b.sql'));
    fs.mkdirSync(path.join(tmp, 'nonsense'));
    assert.throws(() => discoverMigrations(tmp), /unknown schema directory/);
    fs.rmdirSync(path.join(tmp, 'nonsense'));
    fs.writeFileSync(path.join(tmp, 'ops', '0002_idx.sql'), '-- no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS i ON ops.job (kind);');
    const files = discoverMigrations(tmp);
    assert.deepEqual(files.map((f) => f.noTransaction), [false, true]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('compactRanges', () => {
  assert.equal(compactRanges([1, 2, 3, 4, 9, 10, 11, 12]), '1-4, 9-12');
  assert.equal(compactRanges([5]), '5');
  assert.equal(compactRanges([]), '');
});

test('compareCatalog: strict for ops/models, subset for public', () => {
  const base = () => ({
    version: 1,
    note: '',
    schemas: {
      ops: { tables: { t: { kind: 'table', columns: [{ name: 'a', type: 'text', nullable: false, default: null, identity: false }], constraints: [], indexes: [], triggers: [] } }, functions: ['f()'], functionDetails: { 'f()': { signature: 'f()', securityDefiner: true, owner: 'vin_core', config: [] } }, grants: ['vin_models|t|SELECT'] },
      models: { tables: {}, functions: [], functionDetails: {}, grants: [] },
      public: { tables: { p: { kind: 'table', columns: [{ name: 'x', type: 'text', nullable: true, default: null, identity: false }], constraints: [], indexes: [], triggers: [] } }, functions: [], functionDetails: {}, grants: [] },
    },
  });
  assert.deepEqual(compareCatalog(base(), base()), []);
  const extraOps = base();
  extraOps.schemas.ops.tables.u = { kind: 'table', columns: [], constraints: [], indexes: [], triggers: [] };
  assert.ok(compareCatalog(base(), extraOps).some((d) => /extra table/.test(d)));
  const extraPublic = base();
  extraPublic.schemas.public.tables.q = { kind: 'view', columns: [], constraints: [], indexes: [], triggers: [] };
  assert.deepEqual(compareCatalog(base(), extraPublic), [], 'public may grow (P1.2)');
  const missingCol = base();
  missingCol.schemas.public.tables.p.columns = [];
  assert.ok(compareCatalog(base(), missingCol).some((d) => /column missing/.test(d)));
  const extraGrant = base();
  extraGrant.schemas.ops.grants.push('PUBLIC|t|SELECT');
  assert.ok(compareCatalog(base(), extraGrant).some((d) => /extra PUBLIC/.test(d)));
});
