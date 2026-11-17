import { createHash } from 'crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import * as path from 'path';
import { lintAllowances, lintMigration, LintIssue } from './lint';
import { splitSql } from './sql-split';

/**
 * The ONE SQL migration runner of the platform.
 *
 *  - SQL files live in  <dir>/<schema>/NNNN_name.sql  with schema in ops, models, public, dealers. They are applied in that schema
 * order and by file name inside a schema. The migration number ranges are reserved per work package.
 *  - Everything runs under ONE session-level advisory lock, so two replicas (or a replica and the CLI) never migrate at once.
 *  - Every applied file is recorded in ops.schema_migrations (schema, id, sha256, applied_at). A recorded file whose bytes changed
 *    is refused (DriftError): applied files are immutable, a change is a new file.
 *  - A file runs in ONE transaction, together with its ledger row, so a failure leaves nothing behind. A file whose FIRST LINE is
 *    "-- no-transaction" runs outside a transaction, one statement at a time, still under the lock (needed for CREATE INDEX
 *    CONCURRENTLY); such a file must be idempotent (IF NOT EXISTS), because a crash half-way is retried from its start.
 *  - The legacy TypeORM migrations (table public.migrations: ids 1-4 and 9-12, the gap 5-8 is a known fact) are ADOPTED by a baseline
 *    marker: one ledger row per TypeORM migration (schema 'typeorm', kind 'baseline'). The runner never runs them; the app does.
 *  - Pending files pass the additive lint (lint.ts) unless allowDestructive is set.
 *
 * No secret is read or logged here: the connection comes from the caller.
 */

export interface SqlResult {
  rows: any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  rowCount: number | null;
}
/** The subset of pg.Client the runner uses (the project has no @types/pg, and none is added for this). */
export interface SqlClient {
  query(text: string, values?: unknown[]): Promise<SqlResult>;
}

export const SCHEMA_ORDER = ['ops', 'models', 'public', 'dealers'];
export const REQUIRED_ROLES = ['vin_core', 'vin_models', 'vin_batch', 'vin_backup'];
export const REQUIRED_SCHEMAS = ['ops', 'models'];
export const RUNNER_ROLE = 'vin_core';
/** Session advisory lock held for the whole run. A constant: every replica and the CLI compute the same key on the server. */
export const LOCK_KEY_SQL = "hashtextextended('vin-platform:schema-migrations', 0)";
export const NO_TX_MARKER = '-- no-transaction';
const FILE_RE = /^(\d{4})_([a-z0-9][a-z0-9_]*)\.sql$/;

export class DriftError extends Error {}
export class PreflightError extends Error {}
export class LintError extends Error {
  constructor(message: string, readonly issues: Array<LintIssue & { file: string }>) {
    super(message);
  }
}
export class LockTimeoutError extends Error {}

export interface MigrationFile {
  schema: string;
  id: string; // file name without .sql
  fileName: string;
  sha256: string;
  noTransaction: boolean;
  sql: string;
}

export interface MigrationStatus {
  schema: string;
  id: string;
  state: 'applied' | 'pending' | 'drift' | 'missing-file';
  sha256?: string;
  appliedAt?: string;
}

export interface ApplyOptions {
  /** directory holding ops/ models/ public/ dealers/ */
  dir: string;
  log?: (message: string) => void;
  /** how long to wait for the advisory lock (default 120 s) */
  lockTimeoutMs?: number;
  /** lock_timeout for DDL statements, seconds (default 30; 0 = off) */
  statementLockTimeoutSeconds?: number;
  /** skip the additive lint (only) */
  allowDestructive?: boolean;
  /** report what would be applied, change nothing except taking the lock */
  dryRun?: boolean;
}

export interface ApplyReport {
  applied: string[];
  alreadyApplied: number;
  baseline: BaselineReport;
  unknownInLedger: string[];
  invalidIndexes: string[];
  lockWaitedMs: number;
}

export interface BaselineReport {
  adopted: number;
  total: number;
  ids: number[];
  gapIds: number[];
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Reads and validates the migration files below `dir`. Throws on a bad name, an unknown schema directory or a duplicate number. */
export function discoverMigrations(dir: string): MigrationFile[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new PreflightError(`migration directory not found: ${dir}`);
  }
  const unknownDirs = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !SCHEMA_ORDER.includes(e.name))
    .map((e) => e.name);
  if (unknownDirs.length) {
    throw new PreflightError(`unknown schema directory under ${dir}: ${unknownDirs.join(', ')} (allowed: ${SCHEMA_ORDER.join(', ')})`);
  }
  const files: MigrationFile[] = [];
  for (const schema of SCHEMA_ORDER) {
    const sdir = path.join(dir, schema);
    if (!existsSync(sdir)) continue;
    const seen = new Map<string, string>();
    const names = readdirSync(sdir).filter((f) => !f.startsWith('.')).sort();
    for (const fileName of names) {
      const m = FILE_RE.exec(fileName);
      if (!m) throw new PreflightError(`bad migration file name ${schema}/${fileName} (expected NNNN_name.sql, lower case)`);
      if (seen.has(m[1])) throw new PreflightError(`two migrations share number ${m[1]} in ${schema}: ${seen.get(m[1])} and ${fileName}`);
      seen.set(m[1], fileName);
      const raw = readFileSync(path.join(sdir, fileName));
      const sql = raw.toString('utf8').replace(/^﻿/, '');
      const firstLine = sql.split('\n', 1)[0].trim();
      files.push({
        schema,
        id: fileName.replace(/\.sql$/, ''),
        fileName,
        sha256: sha256Hex(raw),
        noTransaction: firstLine === NO_TX_MARKER,
        sql,
      });
    }
  }
  return files;
}

const LEDGER_DDL = `
CREATE TABLE IF NOT EXISTS ops.schema_migrations (
  "schema"       text        NOT NULL,
  id             text        NOT NULL,
  sha256         text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  kind           text        NOT NULL DEFAULT 'sql' CHECK (kind IN ('sql', 'baseline')),
  applied_at     timestamptz NOT NULL DEFAULT now(),
  applied_by     text        NOT NULL DEFAULT session_user,
  duration_ms    integer,
  no_transaction boolean     NOT NULL DEFAULT false,
  note           text,
  PRIMARY KEY ("schema", id)
)`;

async function one(client: SqlClient, text: string, values?: unknown[]): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await client.query(text, values);
  return r.rows[0];
}

/** Role, schema and legacy-schema checks. Returns after switching to vin_core when a superuser connected. */
export async function preflight(client: SqlClient, log: (m: string) => void): Promise<void> {
  const who = await one(
    client,
    `SELECT current_user AS cu, session_user AS su, (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) AS super, current_database() AS db`,
  );
  const roles = await client.query(`SELECT rolname FROM pg_catalog.pg_roles WHERE rolname = ANY ($1)`, [REQUIRED_ROLES]);
  const haveRoles = new Set(roles.rows.map((r) => r.rolname));
  const missingRoles = REQUIRED_ROLES.filter((r) => !haveRoles.has(r));
  if (missingRoles.length) {
    throw new PreflightError(
      `database bootstrap not applied: role(s) ${missingRoles.join(', ')} missing. A DBA runs deploy/db/bootstrap/roles.sql and schemas.sql first.`,
    );
  }
  const schemas = await client.query(`SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname = ANY ($1)`, [REQUIRED_SCHEMAS]);
  const haveSchemas = new Set(schemas.rows.map((r) => r.nspname));
  const missingSchemas = REQUIRED_SCHEMAS.filter((s) => !haveSchemas.has(s));
  if (missingSchemas.length) {
    throw new PreflightError(
      `database bootstrap not applied: schema(s) ${missingSchemas.join(', ')} missing. A DBA runs deploy/db/bootstrap/schemas.sql first.`,
    );
  }
  if (who.cu !== RUNNER_ROLE) {
    if (!who.super) {
      throw new PreflightError(
        `the migration runner must connect as ${RUNNER_ROLE} (or a superuser, which then runs SET ROLE ${RUNNER_ROLE}); it connected as ${who.cu}`,
      );
    }
    await client.query(`SET ROLE ${RUNNER_ROLE}`);
    log(`connected as superuser ${who.su}: running as ${RUNNER_ROLE} so every new object is owned by ${RUNNER_ROLE}`);
  }
  const legacy = await one(client, `SELECT to_regclass('public.migrations') IS NOT NULL AS present`);
  if (!legacy.present) {
    throw new PreflightError(
      'the legacy schema is not there: public.migrations (TypeORM) does not exist. Run the TypeORM migrations first (the app with DB_MIGRATE=true, or npm run migration:run), then this runner.',
    );
  }
}

async function acquireLock(client: SqlClient, timeoutMs: number, log: (m: string) => void): Promise<number> {
  const started = Date.now();
  let warned = false;
  for (;;) {
    const r = await one(client, `SELECT pg_try_advisory_lock(${LOCK_KEY_SQL}) AS ok`);
    if (r.ok) return Date.now() - started;
    if (!warned) {
      log('another migration run holds the advisory lock; waiting');
      warned = true;
    }
    if (Date.now() - started >= timeoutMs) {
      throw new LockTimeoutError(`could not take the migration advisory lock within ${timeoutMs} ms (another runner is migrating)`);
    }
    await sleep(250);
  }
}

async function releaseLock(client: SqlClient): Promise<void> {
  try {
    await client.query(`SELECT pg_advisory_unlock(${LOCK_KEY_SQL})`);
  } catch {
    /* the session is closing anyway */
  }
}

async function ensureLedger(client: SqlClient): Promise<void> {
  const r = await one(client, `SELECT to_regclass('ops.schema_migrations') IS NOT NULL AS present`);
  if (!r.present) {
    await client.query(LEDGER_DDL);
    await client.query(`COMMENT ON TABLE ops.schema_migrations IS 'Migration ledger written by the Nest MigrationsService: (schema, id, sha256, applied_at). Applied files are immutable.'`);
  }
}

/** Records every TypeORM migration that exists in public.migrations as a baseline row. Never changes public.migrations. */
export async function adoptBaseline(client: SqlClient, log: (m: string) => void): Promise<BaselineReport> {
  const rows = (await client.query(`SELECT id, "timestamp", name FROM public.migrations ORDER BY id`)).rows;
  const ids: number[] = rows.map((r) => Number(r.id));
  const max = ids.length ? Math.max(...ids) : 0;
  const present = new Set(ids);
  const gapIds: number[] = [];
  for (let i = 1; i <= max; i++) if (!present.has(i)) gapIds.push(i);

  let adopted = 0;
  for (const r of rows) {
    const digest = sha256Hex(`typeorm|${r.id}|${r.timestamp}|${r.name}`);
    const ins = await client.query(
      `INSERT INTO ops.schema_migrations ("schema", id, sha256, kind, note)
       VALUES ('typeorm', $1, $2, 'baseline', $3) ON CONFLICT ("schema", id) DO NOTHING`,
      [String(r.name), digest, `TypeORM migrations row id ${r.id}, timestamp ${r.timestamp}; adopted, never re-run by this runner`],
    );
    adopted += ins.rowCount ?? 0;
  }
  if (rows.length) {
    const gapNote = gapIds.length
      ? `ids ${compactRanges(gapIds)} are absent from public.migrations (known gap: never applied in this lineage); the ${rows.length} rows present are adopted as they are, the gap is not filled`
      : 'no gap in the id sequence';
    const marker = await client.query(
      `INSERT INTO ops.schema_migrations ("schema", id, sha256, kind, note)
       VALUES ('typeorm', '_baseline', $1, 'baseline', $2) ON CONFLICT ("schema", id) DO NOTHING`,
      [sha256Hex(rows.map((r) => `${r.id}|${r.timestamp}|${r.name}`).join('\n')), `baseline marker: ${rows.length} TypeORM migrations adopted (ids ${compactRanges(ids)}); ${gapNote}`],
    );
    if ((marker.rowCount ?? 0) > 0) log(`baseline marker written: ${rows.length} TypeORM migrations adopted (ids ${compactRanges(ids)}); gap ${gapIds.length ? compactRanges(gapIds) : 'none'}`);
  }
  if (adopted > 0) log(`baseline: ${adopted} TypeORM migration(s) newly adopted`);
  return { adopted, total: rows.length, ids, gapIds };
}

export function compactRanges(ids: number[]): string {
  const sorted = [...ids].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i === sorted.length - 1 || sorted[i + 1] !== sorted[i] + 1) {
      parts.push(start === i ? String(sorted[i]) : `${sorted[start]}-${sorted[i]}`);
      start = i + 1;
    }
  }
  return parts.join(', ');
}

async function loadLedger(client: SqlClient): Promise<Map<string, { sha256: string; kind: string; appliedAt: string }>> {
  const r = await client.query(`SELECT "schema", id, sha256, kind, applied_at FROM ops.schema_migrations`);
  const m = new Map<string, { sha256: string; kind: string; appliedAt: string }>();
  for (const row of r.rows) m.set(`${row.schema}/${row.id}`, { sha256: row.sha256, kind: row.kind, appliedAt: new Date(row.applied_at).toISOString() });
  return m;
}

async function applyOne(client: SqlClient, f: MigrationFile, log: (m: string) => void): Promise<void> {
  const started = Date.now();
  const record = (): Promise<SqlResult> =>
    client.query(
      `INSERT INTO ops.schema_migrations ("schema", id, sha256, kind, duration_ms, no_transaction) VALUES ($1, $2, $3, 'sql', $4, $5)`,
      [f.schema, f.id, f.sha256, Date.now() - started, f.noTransaction],
    );
  if (f.noTransaction) {
    log(`applying ${f.schema}/${f.id} (no-transaction, statement by statement)`);
    for (const stmt of splitSql(f.sql)) {
      await client.query(stmt);
    }
    await record();
    return;
  }
  log(`applying ${f.schema}/${f.id}`);
  await client.query('BEGIN');
  try {
    await client.query(f.sql);
    await record();
    await client.query('COMMIT');
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* the connection is gone; the server rolls back */
    }
    const err = e as Error & { code?: string; position?: string };
    throw new Error(`migration ${f.schema}/${f.id} failed and was rolled back: ${err.message}${err.code ? ` [${err.code}]` : ''}`);
  }
}

/** The status of every file and every ledger row, without changing anything (except creating nothing). Needs the ledger to exist. */
export async function migrationStatus(client: SqlClient, dir: string): Promise<MigrationStatus[]> {
  const files = discoverMigrations(dir);
  const exists = await one(client, `SELECT to_regclass('ops.schema_migrations') IS NOT NULL AS present`);
  const ledger = exists.present ? await loadLedger(client) : new Map();
  const out: MigrationStatus[] = [];
  const known = new Set<string>();
  for (const f of files) {
    const key = `${f.schema}/${f.id}`;
    known.add(key);
    const row = ledger.get(key);
    if (!row) out.push({ schema: f.schema, id: f.id, state: 'pending' });
    else out.push({ schema: f.schema, id: f.id, state: row.sha256 === f.sha256 ? 'applied' : 'drift', sha256: row.sha256, appliedAt: row.appliedAt });
  }
  for (const [key, row] of ledger) {
    if (known.has(key) || row.kind === 'baseline') continue;
    const [schema, ...rest] = key.split('/');
    out.push({ schema, id: rest.join('/'), state: 'missing-file', sha256: row.sha256, appliedAt: row.appliedAt });
  }
  return out;
}

/** Runs the whole procedure on a connected client: preflight, lock, ledger, baseline, pending files. */
export async function applyMigrations(client: SqlClient, opts: ApplyOptions): Promise<ApplyReport> {
  const log = opts.log ?? ((): void => undefined);
  const files = discoverMigrations(opts.dir);
  await preflight(client, log);

  const lockWaitedMs = await acquireLock(client, opts.lockTimeoutMs ?? 120_000, log);
  const applied: string[] = [];
  try {
    const lt = opts.statementLockTimeoutSeconds ?? 30;
    if (lt > 0) await client.query(`SET lock_timeout = '${Math.floor(lt)}s'`);
    await ensureLedger(client);
    const baseline = await adoptBaseline(client, log);
    const ledger = await loadLedger(client);

    // drift first: refuse before changing anything
    const drifted = files.filter((f) => {
      const row = ledger.get(`${f.schema}/${f.id}`);
      return row !== undefined && row.sha256 !== f.sha256;
    });
    if (drifted.length) {
      throw new DriftError(
        `applied migration file(s) changed after they were applied: ${drifted.map((f) => `${f.schema}/${f.id}`).join(', ')}. Applied files are immutable; add a new file instead.`,
      );
    }
    const pending = files.filter((f) => !ledger.has(`${f.schema}/${f.id}`));

    if (!opts.allowDestructive) {
      const issues: Array<LintIssue & { file: string }> = [];
      for (const f of pending) for (const i of lintMigration(f.schema, f.sql)) issues.push({ ...i, file: `${f.schema}/${f.id}` });
      if (issues.length) {
        throw new LintError(
          `additive-migration lint failed: ${issues.map((i) => `${i.file}: ${i.rule} [${i.statement.slice(0, 80)}]`).join('; ')}`,
          issues,
        );
      }
      for (const f of pending) {
        const allowed = lintAllowances(f.sql);
        if (allowed.length) log(`NOTICE: ${f.schema}/${f.id} carries reviewed lint exception(s): ${allowed.join(', ')}`);
      }
    }

    const known = new Set(files.map((f) => `${f.schema}/${f.id}`));
    const unknownInLedger = [...ledger.entries()].filter(([k, v]) => v.kind === 'sql' && !known.has(k)).map(([k]) => k);
    if (unknownInLedger.length) {
      log(`WARNING: ledger rows without a file in this release (a newer release was applied before?): ${unknownInLedger.join(', ')}`);
    }

    if (opts.dryRun) {
      for (const f of pending) log(`would apply ${f.schema}/${f.id}${f.noTransaction ? ' (no-transaction)' : ''}`);
    } else {
      for (const f of pending) {
        await applyOne(client, f, log);
        applied.push(`${f.schema}/${f.id}`);
      }
    }

    const invalid = await client.query(
      `SELECT n.nspname || '.' || c.relname AS idx FROM pg_catalog.pg_index i
         JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE NOT i.indisvalid AND n.nspname = ANY ($1) ORDER BY 1`,
      [SCHEMA_ORDER],
    );
    const invalidIndexes = invalid.rows.map((r) => String(r.idx));
    if (invalidIndexes.length) log(`WARNING: invalid index(es) left by an interrupted CREATE INDEX CONCURRENTLY: ${invalidIndexes.join(', ')} (drop and re-run)`);

    log(applied.length ? `applied ${applied.length} migration(s)` : 'nothing to apply: the database is current');
    return { applied, alreadyApplied: files.length - pending.length, baseline, unknownInLedger, invalidIndexes, lockWaitedMs };
  } finally {
    await releaseLock(client);
  }
}
