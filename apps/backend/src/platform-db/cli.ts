/* eslint-disable no-console */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import * as path from 'path';
import { compareCatalog, readCatalog, CatalogSnapshot } from './introspect';
import { adoptBaseline, applyMigrations, discoverMigrations, migrationStatus, preflight, SqlClient } from './migrator';
import { lintMigration } from './lint';

/**
 * Command line of the platform DB runner. Runs wherever node and the compiled backend are (the host, the container); never prints a
 * connection string or a password.
 *
 *   node dist/platform-db/cli.js apply        [--dir DIR] [--dry-run] [--allow-destructive]   take the lock, adopt the baseline, apply pending files
 *   node dist/platform-db/cli.js status       [--dir DIR]                                     applied / pending / drift per file (exit 1 on drift)
 *   node dist/platform-db/cli.js baseline                                                      adopt the TypeORM migrations only
 *   node dist/platform-db/cli.js lint         [--dir DIR]                                     additive lint of every file, no database needed
 *   node dist/platform-db/cli.js expected     [--file FILE]                                   compare the catalog with db/expected.json (exit 1 on a difference)
 *   node dist/platform-db/cli.js gen-expected [--out FILE]                                    write the catalog as db/expected.json (stdout without --out)
 *
 * Connection: DATABASE_URL, or the libpq variables (PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD). The role must be vin_core, or a
 * superuser (the runner then does SET ROLE vin_core).
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function flag(name: string): boolean {
  return process.argv.includes(name);
}

async function connect(): Promise<{ client: SqlClient; end: () => Promise<void> }> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Client } = require('pg');
  const cfg = process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {};
  const client = new Client({ ...cfg, application_name: 'platform-db-cli' });
  await client.connect();
  return { client: client as SqlClient, end: () => client.end() };
}

async function main(): Promise<number> {
  const cmd = process.argv[2] ?? 'help';
  const dir = arg('--dir') ?? path.join(__dirname, 'sql');
  const log = (m: string): void => console.log(`[platform-db] ${m}`);

  if (cmd === 'lint') {
    let bad = 0;
    const files = discoverMigrations(dir);
    for (const f of files) {
      for (const i of lintMigration(f.schema, f.sql)) {
        bad++;
        console.log(`LINT ${f.schema}/${f.id}: ${i.rule}: ${i.statement}`);
      }
    }
    console.log(`lint: ${files.length} file(s), ${bad} issue(s)`);
    return bad ? 1 : 0;
  }

  if (cmd === 'help' || !['apply', 'status', 'baseline', 'expected', 'gen-expected'].includes(cmd)) {
    console.log('usage: cli.js apply|status|baseline|lint|expected|gen-expected  (see the header of cli.ts)');
    return cmd === 'help' ? 0 : 2;
  }

  const { client, end } = await connect();
  try {
    if (cmd === 'apply') {
      const rep = await applyMigrations(client, { dir, log, dryRun: flag('--dry-run'), allowDestructive: flag('--allow-destructive') });
      console.log(
        `apply: applied=${rep.applied.length} already_applied=${rep.alreadyApplied} baseline_rows=${rep.baseline.total} (newly adopted ${rep.baseline.adopted}; gap ${rep.baseline.gapIds.join(',') || 'none'}) invalid_indexes=${rep.invalidIndexes.length} lock_waited_ms=${rep.lockWaitedMs}`,
      );
      return 0;
    }
    if (cmd === 'status') {
      await preflight(client, log);
      const st = await migrationStatus(client, dir);
      for (const s of st) console.log(`${s.state.padEnd(12)} ${s.schema}/${s.id}${s.appliedAt ? `  ${s.appliedAt}` : ''}`);
      const count = (k: string): number => st.filter((s) => s.state === k).length;
      console.log(`status: applied=${count('applied')} pending=${count('pending')} drift=${count('drift')} missing_file=${count('missing-file')}`);
      return count('drift') ? 1 : 0;
    }
    if (cmd === 'baseline') {
      await preflight(client, log);
      const ex = await client.query(`SELECT to_regclass('ops.schema_migrations') IS NOT NULL AS present`);
      if (!ex.rows[0].present) throw new Error('the ledger does not exist yet: run apply first');
      const b = await adoptBaseline(client, log);
      console.log(`baseline: ${b.total} TypeORM migration(s) present, ${b.adopted} newly adopted, gap ids: ${b.gapIds.join(',') || 'none'}`);
      return 0;
    }
    const catalog = await readCatalog(client);
    if (cmd === 'gen-expected') {
      const out = arg('--out');
      const text = `${JSON.stringify(catalog, null, 2)}\n`;
      if (out) {
        writeFileSync(out, text);
        console.log(`gen-expected: wrote ${out} (${Object.entries(catalog.schemas).map(([s, v]) => `${s}: ${Object.keys(v.tables).length} tables/views, ${v.functions.length} functions, ${v.grants.length} grants`).join('; ')})`);
      } else {
        process.stdout.write(text);
      }
      return 0;
    }
    // expected
    const file = arg('--file') ?? path.join(__dirname, 'db', 'expected.json');
    if (!existsSync(file)) throw new Error(`expected file not found: ${file}`);
    const expected = JSON.parse(readFileSync(file, 'utf8')) as CatalogSnapshot;
    const diffs = compareCatalog(expected, catalog);
    for (const d of diffs) console.log(`DIFF ${d}`);
    const sizes = Object.entries(catalog.schemas).map(([s, v]) => `${s}=${Object.keys(v.tables).length} tables/views`).join(' ');
    console.log(`expected: ${diffs.length === 0 ? 'MATCH' : `${diffs.length} difference(s)`} (${sizes}, file ${path.basename(file)})`);
    return diffs.length ? 1 : 0;
  } finally {
    await end();
  }
}

main().then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(`platform-db: ${err.constructor.name}: ${err.message}`);
    process.exit(1);
  },
);
