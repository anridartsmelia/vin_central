/**
 * Operator CLI of the scheduler. Run it where the backend is built, with a database connection of role vin_core:
 *
 *   node dist/scheduler/scheduler.cli.js status
 *       who leads, the demo hold, the defined pipelines (and what is wrong with one), the last runs
 *   node dist/scheduler/scheduler.cli.js hold on [--until 2026-10-22T18:00:00Z] [--reason "investor demo"]
 *   node dist/scheduler/scheduler.cli.js hold off
 *   node dist/scheduler/scheduler.cli.js hold status
 *       the demo hold (app_settings 'demoHold'): the nightly pipelines do not start and no further step is enqueued while it is
 *       active; what already runs goes on. --until makes it expire by itself.
 *   node dist/scheduler/scheduler.cli.js pipelines validate FILE     check a definition file (no database needed)
 *   node dist/scheduler/scheduler.cli.js pipelines set FILE          validate, then store it as app_settings 'pipelines'
 *   node dist/scheduler/scheduler.cli.js pipelines show              print what is stored
 *   node dist/scheduler/scheduler.cli.js run <pipeline>              start a run by hand (the leader advances it)
 *   node dist/scheduler/scheduler.cli.js retention [--dry-run]       one retention pass now
 *
 * Connection: DATABASE_URL, or the libpq variables (PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD). No password or connection
 * string is ever printed. The format of a pipeline definition is documented in scheduler/pipeline.ts.
 */
import { readFileSync } from 'fs';
import { hostname, userInfo } from 'os';
import { DemoHoldService } from './demo-hold.service';
import { parsePipelines } from './pipeline';
import { PipelineRunnerService, PIPELINES_KEY } from './pipeline-runner.service';
import { RetentionService } from './retention.service';

interface Pg {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
  end(): Promise<void>;
}

async function connect(): Promise<Pg> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Client } = require('pg');
  const cfg = process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {};
  const client = new Client({ ...cfg, application_name: 'scheduler-cli' });
  await client.connect();
  return client as Pg;
}

/** What the services need from TypeORM's DataSource and from SettingsService, on top of a plain pg client. */
function adapters(pg: Pg) {
  const db = {
    query: async (sql: string, params?: unknown[]) => (await pg.query(sql, params)).rows,
    transaction: async <T>(fn: (em: { query: (sql: string, params?: unknown[]) => Promise<any[]> }) => Promise<T>): Promise<T> => {
      await pg.query('BEGIN');
      try {
        const out = await fn({ query: async (sql, params) => (await pg.query(sql, params)).rows });
        await pg.query('COMMIT');
        return out;
      } catch (e) {
        await pg.query('ROLLBACK');
        throw e;
      }
    },
  };
  const settings = {
    getRaw: async (key: string) => {
      const r = await pg.query('SELECT value FROM app_settings WHERE key = $1', [key]);
      return r.rows[0]?.value ?? null;
    },
    setRaw: async (key: string, value: unknown) => {
      await pg.query(
        `INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, JSON.stringify(value)],
      );
      return value;
    },
  };
  return { db, settings };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const USAGE = 'usage: scheduler.cli.js status | hold on|off|status [--until ISO] [--reason TEXT] | pipelines validate|set FILE | pipelines show | run <pipeline> | retention [--dry-run]';

function readJson(file: string | undefined): unknown {
  if (!file) throw new Error('a FILE is required');
  return JSON.parse(readFileSync(file, 'utf8'));
}

async function main(): Promise<number> {
  const [cmd, sub] = [process.argv[2] ?? 'help', process.argv[3]];

  if (cmd === 'pipelines' && sub === 'validate') {
    const { pipelines, errors } = parsePipelines(readJson(process.argv[4]));
    for (const p of Object.values(pipelines)) {
      console.log(`ok: ${p.name}: ${p.steps.length} step(s), schedule ${p.schedule ?? '(by hand)'} ${p.timezone}, enabled=${p.enabled}, holdable=${p.holdable}`);
    }
    for (const e of errors) console.error(`ERROR ${e}`);
    return errors.length ? 1 : 0;
  }
  if (!['status', 'hold', 'pipelines', 'run', 'retention'].includes(cmd)) {
    console.log(USAGE);
    return cmd === 'help' ? 0 : 2;
  }

  const pg = await connect();
  try {
    const { db, settings } = adapters(pg);
    const hold = new DemoHoldService(settings as any);
    const by = `cli:${userInfo().username}@${hostname()}`;

    if (cmd === 'hold') {
      if (sub === 'on') {
        const s = await hold.set(true, { until: arg('--until') ?? null, reason: arg('--reason') ?? null, by });
        console.log(`demo hold ON${s.until ? ` until ${s.until}` : ' (no end time: switch it off with "hold off")'}${s.reason ? `, reason: ${s.reason}` : ''}`);
        return 0;
      }
      if (sub === 'off') {
        await hold.set(false, { by });
        console.log('demo hold OFF');
        return 0;
      }
      if (sub === 'status') {
        const s = await hold.get();
        console.log(`demo hold: ${s.active ? 'ACTIVE' : 'off'}${s.enabled && !s.active ? ' (expired)' : ''} until=${s.until ?? '-'} reason=${s.reason ?? '-'} set_by=${s.setBy ?? '-'} set_at=${s.setAt ?? '-'}`);
        return 0;
      }
      console.error(USAGE);
      return 2;
    }

    if (cmd === 'pipelines') {
      if (sub === 'show') {
        console.log(JSON.stringify(await settings.getRaw(PIPELINES_KEY), null, 2));
        return 0;
      }
      if (sub === 'set') {
        const raw = readJson(process.argv[4]);
        const { pipelines, errors } = parsePipelines(raw);
        if (errors.length) {
          for (const e of errors) console.error(`ERROR ${e}`);
          console.error('nothing was stored');
          return 1;
        }
        await settings.setRaw(PIPELINES_KEY, raw);
        console.log(`stored ${Object.keys(pipelines).length} pipeline(s): ${Object.keys(pipelines).join(', ')}`);
        return 0;
      }
      console.error(USAGE);
      return 2;
    }

    const runner = new PipelineRunnerService(db as any, settings as any, hold);

    if (cmd === 'run') {
      const name = sub;
      if (!name) { console.error(USAGE); return 2; }
      const r = await runner.startManual(name, by);
      if ('error' in r) { console.error(`run: ${r.error}`); return 1; }
      console.log(`run #${r.id} of ${name} started; the scheduler leader moves it forward`);
      return 0;
    }

    if (cmd === 'retention') {
      const svc = new RetentionService(db as any, { get: (k: string, d: unknown) => process.env[k] ?? d } as any);
      const out = await svc.run({ dryRun: process.argv.includes('--dry-run') });
      for (const r of out) console.log(`${r.task.padEnd(34)} ${r.rows < 0 ? `FAILED ${r.error}` : r.rows}`);
      return out.some((r) => r.rows < 0) ? 1 : 0;
    }

    // status
    const leader = (await pg.query(`SELECT instance, host, pid, started_at, last_run_at, detail, now() - last_run_at AS age FROM ops.scheduler_state WHERE name = 'leader'`)).rows[0];
    console.log(leader
      ? `leader: ${leader.instance} (pid ${leader.pid}) since ${new Date(leader.started_at).toISOString()}, last tick ${Math.round(Number((await pg.query(`SELECT extract(epoch FROM now() - $1::timestamptz) AS s`, [leader.last_run_at])).rows[0].s))} s ago`
      : 'leader: no scheduler has ticked yet');
    const s = await hold.get();
    console.log(`demo hold: ${s.active ? 'ACTIVE' : 'off'}${s.reason ? ` (${s.reason})` : ''}${s.until ? ` until ${s.until}` : ''}`);
    const { pipelines, errors } = await runner.definitions();
    for (const p of Object.values(pipelines)) console.log(`pipeline ${p.name}: ${p.steps.length} steps, ${p.schedule ?? 'by hand'} ${p.timezone}, enabled=${p.enabled}`);
    for (const e of errors) console.log(`pipeline PROBLEM: ${e}`);
    const runs = (await pg.query(`SELECT id, pipeline, status, trigger, run_key, note, created_at, finished_at FROM ops.pipeline_run ORDER BY id DESC LIMIT 10`)).rows;
    for (const r of runs) console.log(`run #${r.id} ${r.pipeline} ${r.status} (${r.trigger}, ${r.run_key})${r.note ? ` ${r.note}` : ''}`);
    return 0;
  } finally {
    await pg.end();
  }
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`scheduler.cli: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
