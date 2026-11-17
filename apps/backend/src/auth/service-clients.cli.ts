/* eslint-disable no-console */
import { randomBytes } from 'crypto';
import { existsSync, unlinkSync, writeFileSync } from 'fs';
import { sha256Hex, SERVICE_SCOPES } from './service-token.service';

/**
 * Command line for ops.service_client, the table of scoped, hashed service
 * tokens (docs/contracts/identity-assertion.md section 3).
 *
 *   node dist/auth/service-clients.cli.js list
 *   node dist/auth/service-clients.cli.js seed-from-env
 *       For each class in CLASS_DEFAULTS whose environment variable is set
 *       (SERVICE_TOKEN_MODELS_API, SERVICE_TOKEN_WORKER_BATCH, SERVICE_TOKEN_WORKER_GPU,
 *       SERVICE_TOKEN_WORKER_SCRAPE), upsert the row: the SHA-256 of the token and the
 *       class's scopes, capabilities and queues. Idempotent. An existing row keeps its
 *       is_active (a revoked class stays revoked until `activate`).
 *   node dist/auth/service-clients.cli.js create <name> --scopes a,b [--capabilities x,y] [--queues q]
 *                                                 [--expires-days N] --out FILE
 *       Mint a NEW token (32 random bytes, hex) and write it to FILE (mode 600, never overwritten) as
 *       SERVICE_TOKEN=...; only its hash goes to the database. The token is never printed.
 *   node dist/auth/service-clients.cli.js revoke <name>      is_active = false
 *   node dist/auth/service-clients.cli.js activate <name>    is_active = true
 *
 * Connection: DATABASE_URL, or the libpq variables (PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD);
 * the role must be vin_core (it owns ops.service_client). No token and no connection string is ever printed.
 */

export interface ClassDefaults {
  /** The environment variable the plaintext token is read from (stage-service-tokens.env). */
  env: string;
  scopes: string[];
  capabilities: string[];
  queues: string[];
  notes: string;
}

/**
 * The four client classes of the plan and what each may do over HTTP. Workers that connect to
 * Postgres directly (batch, gpu) are limited by ops.queue_grant, not by this table; their token is
 * for the rare call to Nest and starts with no scope. Change a class here and re-run seed-from-env.
 */
export const CLASS_DEFAULTS: Record<string, ClassDefaults> = {
  'models-api': {
    env: 'SERVICE_TOKEN_MODELS_API',
    scopes: ['internal:spend', 'internal:profile'],
    capabilities: [],
    queues: [],
    notes: 'The Python API calling Nest (spend ledger, VIN profile). Never a browser.',
  },
  'worker-batch': {
    env: 'SERVICE_TOKEN_WORKER_BATCH',
    scopes: [],
    capabilities: [],
    queues: ['batch'],
    notes: 'Batch workers. They claim through ops.claim as role vin_batch; no HTTP scope needed yet.',
  },
  'worker-gpu': {
    env: 'SERVICE_TOKEN_WORKER_GPU',
    scopes: [],
    capabilities: ['gpu'],
    queues: ['gpu'],
    notes: 'GPU workers. They claim through ops.claim as role vin_batch; no HTTP scope needed yet.',
  },
  'worker-scrape': {
    env: 'SERVICE_TOKEN_WORKER_SCRAPE',
    scopes: ['worker:claim'],
    capabilities: ['scrape.copart', 'scrape.iaai', 'scrape.myauto', 'scrape.autohelperbot', 'office-vpn'],
    queues: ['scrape'],
    notes: 'Scraper workers calling /api/worker-api/*. capabilities is the most a scraper may advertise; an AutoHelperBot job needs office-vpn.',
  },
};

/** A token must be at least 32 characters of printable, non-space ASCII (the generated ones are 64 hex). */
export function validateToken(token: string | undefined): string | null {
  if (!token) return 'is not set';
  if (token.length < 32) return 'is shorter than 32 characters';
  if (token.length > 512) return 'is longer than 512 characters';
  if (!/^[\x21-\x7e]+$/.test(token)) return 'contains spaces or non-printable characters';
  return null;
}

export function validateScopes(scopes: string[]): string | null {
  const bad = scopes.filter((s) => !(SERVICE_SCOPES as readonly string[]).includes(s));
  return bad.length ? `unknown scope(s): ${bad.join(', ')} (allowed: ${SERVICE_SCOPES.join(', ')})` : null;
}

interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
  end(): Promise<void>;
}

async function connect(): Promise<Db> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Client } = require('pg');
  const cfg = process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {};
  const client = new Client({ ...cfg, application_name: 'service-clients-cli' });
  await client.connect();
  return client as Db;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const list = (s: string | undefined): string[] => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

const UPSERT = `
  INSERT INTO ops.service_client AS c (name, token_sha256, scopes, capabilities, queues, created_by, notes)
  VALUES ($1, $2, $3::text[], $4::text[], $5::text[], current_user, $6)
  ON CONFLICT (name) DO UPDATE
     SET token_sha256 = EXCLUDED.token_sha256, scopes = EXCLUDED.scopes, capabilities = EXCLUDED.capabilities,
         queues = EXCLUDED.queues, notes = EXCLUDED.notes,
         rotated_at = CASE WHEN c.token_sha256 IS DISTINCT FROM EXCLUDED.token_sha256 THEN now() ELSE c.rotated_at END
  RETURNING (xmax = 0) AS inserted, is_active`;

async function main(): Promise<number> {
  const cmd = process.argv[2] ?? 'help';
  if (!['list', 'seed-from-env', 'create', 'revoke', 'activate'].includes(cmd)) {
    console.log('usage: service-clients.cli.js list | seed-from-env | create <name> --scopes a,b --out FILE | revoke <name> | activate <name>');
    return cmd === 'help' ? 0 : 2;
  }

  if (cmd === 'seed-from-env') {
    // Validate everything before touching the database.
    const todo: Array<[string, ClassDefaults, string]> = [];
    const seen = new Map<string, string>();
    for (const [name, d] of Object.entries(CLASS_DEFAULTS)) {
      const tok = process.env[d.env];
      if (tok === undefined || tok === '') {
        console.log(`${name}: skipped (${d.env} is not set)`);
        continue;
      }
      const why = validateToken(tok);
      if (why) {
        console.error(`${name}: ${d.env} ${why}; nothing was written`);
        return 1;
      }
      const digest = sha256Hex(tok);
      if (seen.has(digest)) {
        console.error(`${name}: ${d.env} has the same value as ${seen.get(digest)}; every class needs its own token; nothing was written`);
        return 1;
      }
      seen.set(digest, name);
      todo.push([name, d, digest]);
    }
    const db = await connect();
    try {
      for (const [name, d, digest] of todo) {
        const r = await db.query(UPSERT, [name, digest, d.scopes, d.capabilities, d.queues, d.notes]);
        console.log(`${name}: ${r.rows[0].inserted ? 'inserted' : 'updated'} (active=${r.rows[0].is_active}) scopes=[${d.scopes.join(',')}] capabilities=${d.capabilities.length} queues=[${d.queues.join(',')}]`);
      }
    } finally {
      await db.end();
    }
    return 0;
  }

  if (cmd === 'create') {
    const name = process.argv[3];
    const out = arg('--out');
    const scopes = list(arg('--scopes'));
    if (!name || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) { console.error('create: a <name> of lowercase letters, digits, . _ - is required'); return 2; }
    if (!out) { console.error('create: --out FILE is required (the token is written there, never printed)'); return 2; }
    if (existsSync(out)) { console.error(`create: ${out} already exists; it is never overwritten`); return 2; }
    const bad = validateScopes(scopes);
    if (bad) { console.error(`create: ${bad}`); return 2; }
    const days = arg('--expires-days') ? Number(arg('--expires-days')) : null;
    if (days !== null && !(days > 0 && days <= 3650)) { console.error('create: --expires-days must be between 1 and 3650'); return 2; }
    const token = randomBytes(32).toString('hex');
    writeFileSync(out, `SERVICE_TOKEN=${token}\n`, { mode: 0o600, flag: 'wx' });
    const db = await connect();
    try {
      await db.query(
        `INSERT INTO ops.service_client (name, token_sha256, scopes, capabilities, queues, expires_at, created_by, notes)
         VALUES ($1, $2, $3::text[], $4::text[], $5::text[], CASE WHEN $6::int IS NULL THEN NULL ELSE now() + make_interval(days => $6::int) END, current_user, 'created by service-clients.cli')`,
        [name, sha256Hex(token), scopes, list(arg('--capabilities')), list(arg('--queues')), days],
      );
      console.log(`create: ${name} created; the token is in ${out} (mode 600)`);
    } catch (e) {
      unlinkSync(out);
      throw e;
    } finally {
      await db.end();
    }
    return 0;
  }

  const db = await connect();
  try {
    if (cmd === 'list') {
      const r = await db.query(
        `SELECT name, is_active, scopes, capabilities, queues, expires_at, last_used_at, rotated_at FROM ops.service_client ORDER BY name`,
      );
      for (const c of r.rows) {
        console.log(
          `${String(c.name).padEnd(20)} active=${c.is_active} scopes=[${c.scopes.join(',')}] capabilities=${c.capabilities.length} queues=[${c.queues.join(',')}] ` +
            `expires=${c.expires_at ? new Date(c.expires_at).toISOString() : '-'} last_used=${c.last_used_at ? new Date(c.last_used_at).toISOString() : '-'}`,
        );
      }
      console.log(`list: ${r.rows.length} client(s)`);
      return 0;
    }
    const name = process.argv[3];
    if (!name) { console.error(`${cmd}: a <name> is required`); return 2; }
    const r = await db.query('UPDATE ops.service_client SET is_active = $2 WHERE name = $1 RETURNING name', [name, cmd === 'activate']);
    if (!r.rows.length) { console.error(`${cmd}: no service client named ${name}`); return 1; }
    console.log(`${cmd}: ${name} is now ${cmd === 'activate' ? 'active' : 'revoked'}`);
    return 0;
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      // Never print a connection string or a token: the message of a pg error can name the host and role, not the password.
      console.error(`service-clients: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}
