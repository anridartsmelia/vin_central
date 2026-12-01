'use strict';
// Stage-database helper for the expertise flow tests. HOST ONLY, STAGE DATABASE ONLY (refuses anything else).
//
//   P22_CTX=<backend build context>  PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD  node e2e/db.cjs ready
//                                                                                 node e2e/db.cjs pick-vin
//                                                                                 node e2e/db.cjs cleanup <vin>
//
//   ready      exit 0 when ops.contract has 'expertise' (the 0400 migration is applied)
//   pick-vin   prints a VIN whose four sources are all held (so a check runs without any paid call) and that has no real check
//   cleanup    removes the fake-engine checks of that VIN (model = 'fake'), their views and feedback; never a real check
//   cleanup-synthetic <ZZEXPERT...>  removes everything the flows left for their made-up VIN (never another VIN)
// The connection settings are in this process's environment, never on a command line.
const path = require('path');
const CTX = process.env.P22_CTX;
if (!CTX) { console.error('P22_CTX (the backend build context, with pg) is not set'); process.exit(2); }
const { Client } = require(path.join(CTX, 'node_modules', 'pg'));

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const db = new Client({ application_name: 'expertise-e2e' });
  await db.connect();
  try {
    const who = await db.query('select current_database() as d, inet_server_port() as p');
    if (who.rows[0].d !== 'vin_central_stage' || Number(who.rows[0].p) !== 5434) {
      console.error(`refusing: connected to ${who.rows[0].d} on port ${who.rows[0].p}, not vin_central_stage on 5434`);
      process.exit(3);
    }
    if (cmd === 'ready') {
      const r = await db.query(`select version from ops.contract where name = 'expertise'`).catch(() => ({ rows: [] }));
      process.exit(Number(r.rows[0]?.version ?? 0) >= 1 ? 0 : 1);
    } else if (cmd === 'pick-vin') {
      const r = await db.query(`
        select a.vin
          from apiauctions_records a
          join nhtsa_decodes n on n.vin = a.vin
          join carfax_reports c on c.vin = a.vin and c.status = 'Success'
          join autohelperbot_records h on h.vin = a.vin
         where a.record_count > 0 and a.vin ~ '^[A-Z0-9]{17}$'
           and not exists (select 1 from ops.expertise_check e where e.vin = a.vin and e.model <> 'fake')
         group by a.vin
         order by (a.vin = '4T1BF1FK2EU336816') desc, max(a.photo_count) desc, a.vin
         limit 1`);
      if (!r.rows[0]) { console.error('no VIN on stage has all four sources held'); process.exit(1); }
      console.log(r.rows[0].vin);
    } else if (cmd === 'cleanup-synthetic') {
      // The flows' made-up VIN only (ZZEXPERT...): its checks and the rows its collections left. Each table on its own, so a
      // table that is not there (or a row another table still points at) is reported, not fatal. Its vehicle row stays.
      if (!/^ZZEXPERT[A-Z0-9]{1,9}$/.test(arg ?? '')) { console.error('cleanup-synthetic only takes a ZZEXPERT... VIN'); process.exit(2); }
      const del = [
        ['ops.expertise_check', `delete from ops.expertise_check where vin = $1`],
        ['apiauctions_records', `delete from apiauctions_records where vin = $1`],
        ['nhtsa_decodes', `delete from nhtsa_decodes where vin = $1`],
        ['carfax_reports', `delete from carfax_reports where vin = $1`],
        ['autohelperbot_records', `delete from autohelperbot_records where vin = $1`],
        ['gathering_jobs', `delete from gathering_jobs where vin = $1`],
        ['scrape_jobs', `delete from scrape_jobs where source = 'autohelperbot' and args->>'vin' = $1`],
      ];
      for (const [name, sql] of del) {
        try {
          const r = await db.query(sql, [arg]);
          if (r.rowCount) console.log(`${name}: removed ${r.rowCount}`);
        } catch (e) {
          console.log(`${name}: kept (${String(e && e.message ? e.message : e).slice(0, 120)})`);
        }
      }
    } else if (cmd === 'cleanup') {
      if (!/^[A-Z0-9]{6,17}$/.test(arg ?? '')) { console.error('cleanup needs a VIN'); process.exit(2); }
      const r = await db.query(`delete from ops.expertise_check where vin = $1 and model = 'fake'`, [arg]);
      console.log(`removed ${r.rowCount} fake check(s) of ${arg}`);
    } else {
      console.error('usage: ready | pick-vin | cleanup <vin> | cleanup-synthetic <ZZEXPERT... vin>');
      process.exit(2);
    }
  } finally {
    await db.end();
  }
}
main().catch((e) => { console.error(String(e && e.message ? e.message : e)); process.exit(1); });
