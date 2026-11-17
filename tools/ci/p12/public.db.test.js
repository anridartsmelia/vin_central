'use strict';
/* P1.2 acceptance tests for the core-data contract (apps/backend/src/platform-db/sql/public/**). HOST ONLY, run by tools/ci/P1.2.sh from
   the build context (so that `pg` resolves), against the STAGE database (vin_central_stage, 127.0.0.1:5434) as the real roles over scram.
   The cases that must INSERT rows (synthetic lots and attributes) run on the scratch database P12_SCRATCH_DB inside a transaction that is
   rolled back, never on the shared stage database.

     S  source_trust equals the three trust lists in the code (TypeScript lists loaded from the built dist; Oracle and Lab lists parsed
        from the Python source by the CI script); the diff view
     P  v_vehicle_profile_v1: the picked fields equal the vehicles row (every VIN, and the deterministic 500-VIN sample), claims are
        complete and ordered, index use for `vin = $1` (custom and generic plan), semantics on synthetic data (scratch)
     L  lot time functions (table of cases), v_lots / v_open_lots on stage and on synthetic future lots (scratch)
     G  grants: vin_models and vin_batch read the views and nothing else of public; PUBLIC holds nothing
     D  the data dictionary documents every relation and every column with a PII class
   Passwords are read by helpers.js from the mode-600 env file; nothing is printed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { connectAs, sqlstate } = require('./helpers');

const DB = process.env.P12_DB || 'vin_central_stage';
const SCRATCH = process.env.P12_SCRATCH_DB || '';
const CTX = process.env.P12_CTX || path.resolve(__dirname, '..');
const TRUST_JSON = process.env.P12_TRUST_JSON || '';
const DOC = process.env.P12_DICTIONARY || '';
const PERM = '42501';
const VIEWS = ['v_vehicle_profile_v1', 'v_lots', 'v_open_lots', 'v_source_trust_v1', 'v_source_trust_diff_v1'];

let core, models, batch, backup, scratch;
const rows = async (c, text, values) => (await c.query(text, values)).rows;
const one = async (c, text, values) => (await c.query(text, values))[ 'rows' ][0];

test.before(async () => {
  core = await connectAs('vin_core', DB);
  models = await connectAs('vin_models', DB);
  batch = await connectAs('vin_batch', DB);
  backup = await connectAs('vin_backup', DB);
  assert.equal((await one(core, 'SELECT current_database() AS d')).d, DB);
  if (SCRATCH) scratch = await connectAs('vin_core', SCRATCH);
});
test.after(async () => {
  for (const c of [core, models, batch, backup, scratch]) if (c) await c.end();
});

// ---------------------------------------------------------------- S: source_trust
test('S1 source_trust (order vin-central) equals PRIORITY of attribute-priority.ts, rank for rank, and sourceRank() agrees', async () => {
  const mod = require(path.join(CTX, 'dist', 'provenance', 'attribute-priority.js'));
  const kinds = Object.keys(mod.PRIORITY);
  assert.deepEqual([...kinds].sort(), ['history', 'market', 'other', 'specs']);
  const got = await rows(core, `SELECT key, rank, source FROM public.source_trust WHERE order_name = 'vin-central' ORDER BY key, rank`);
  const byKind = {};
  for (const r of got) {
    assert.equal(r.key in byKind ? byKind[r.key].length + 1 : 1, r.rank, `rank of ${r.key}/${r.source} must be contiguous from 1`);
    (byKind[r.key] ||= []).push(r.source);
  }
  assert.deepEqual(Object.keys(byKind).sort(), kinds.slice().sort(), 'no kind more, none less');
  for (const k of kinds) assert.deepEqual(byKind[k], mod.PRIORITY[k], `order for ${k}`);
  assert.equal((await one(core, `SELECT count(*)::int AS n FROM public.source_trust WHERE order_name = 'vin-central' AND scope <> 'field_kind'`)).n, 0);
  // the function the code really calls
  const all = new Set(['nosuchsource']);
  for (const k of kinds) for (const s of mod.PRIORITY[k]) all.add(s);
  let checked = 0;
  for (const k of kinds) {
    for (const s of all) {
      const code = mod.sourceRank(k, s);
      const r = (await rows(core, `SELECT COALESCE((SELECT rank FROM public.source_trust WHERE order_name = 'vin-central' AND scope = 'field_kind' AND key = $1 AND source = $2), 999) AS r`, [k, s]))[0].r;
      assert.equal(r, code === 999 ? 999 : code + 1, `${k}/${s}`);
      checked++;
    }
  }
  console.log(`source_trust: vin-central equals attribute-priority.ts (${got.length} rows, 4 kinds); sourceRank agrees on ${checked} (kind, source) pairs`);
});

test('S2 source_trust (order oracle) equals resolve.py TRUST and DEFAULT_ORDER; the Lab copy differs only where recorded', async () => {
  assert.ok(TRUST_JSON && fs.existsSync(TRUST_JSON), 'P12_TRUST_JSON (written by tools/ci/P1.2.sh from the Python sources) is missing');
  const src = JSON.parse(fs.readFileSync(TRUST_JSON, 'utf8'));
  const got = await rows(core, `SELECT scope, key, rank, source, field_kind FROM public.source_trust WHERE order_name = 'oracle' ORDER BY scope, key, rank`);
  const fields = {};
  let dflt = [];
  for (const r of got) {
    if (r.scope === 'field') {
      assert.equal(r.key in fields ? fields[r.key].length + 1 : 1, r.rank);
      (fields[r.key] ||= []).push(r.source);
    } else if (r.scope === 'default') {
      assert.equal(r.key, '*');
      assert.equal(dflt.length + 1, r.rank);
      dflt.push(r.source);
    } else assert.fail(`unexpected scope ${r.scope} for order oracle`);
  }
  assert.deepEqual(fields, src.oracle_trust);
  assert.deepEqual(dflt, src.oracle_default);
  // the Lab library keeps a copy (estimate.TRUST); it must stay equal to the Oracle's except the one recorded gap and its default
  const lab = src.lab_trust;
  const missing = Object.keys(src.oracle_trust).filter((k) => !(k in lab));
  assert.deepEqual(missing, ['secondary_damage'], 'the Lab copy lacks exactly secondary_damage');
  for (const k of Object.keys(lab)) assert.deepEqual(lab[k], src.oracle_trust[k], `Lab TRUST[${k}] equals the Oracle's`);
  assert.deepEqual(src.lab_default.slice(0, 5), src.oracle_default.slice(0, 5));
  assert.deepEqual([src.oracle_default[5], src.lab_default[5]], ['carfax', 'vin-central'], 'defaults differ only in the last entry');
  // field_kind of each Oracle field is what the data carries
  const kinds = await rows(core, `SELECT name, array_agg(DISTINCT field_kind) AS k FROM public.vehicle_attributes GROUP BY name`);
  const dataKind = Object.fromEntries(kinds.map((r) => [r.name, r.k]));
  for (const f of await rows(core, `SELECT DISTINCT key, field_kind FROM public.source_trust WHERE order_name = 'oracle' AND scope = 'field'`)) {
    if (f.key in dataKind) assert.deepEqual(dataKind[f.key], [f.field_kind], `field_kind of ${f.key}`);
  }
  console.log(`source_trust: oracle equals resolve.py (${Object.keys(fields).length} fields + default of ${dflt.length}); Lab copy equals it except secondary_damage and the last default entry`);
});

test('S3 v_source_trust_diff_v1 lists every Oracle field with the differences stated', async () => {
  const d = await rows(core, `SELECT * FROM public.v_source_trust_diff_v1 ORDER BY field`);
  assert.equal(d.length, 17);
  const by = Object.fromEntries(d.map((r) => [r.field, r]));
  assert.equal(by.mileage.same_relative_order, false);
  assert.deepEqual(by.mileage.oracle_order, ['copart', 'iaai', 'apiauctions', 'autohelperbot']);
  assert.equal(by.year.same_relative_order, true);
  assert.deepEqual(by.year.oracle_only, []);
  assert.deepEqual(by.year.central_only, ['autoastat', 'autocheck']);
  assert.equal(d.filter((r) => !r.same_relative_order).length, 6, 'six fields rank the shared sources differently');
  assert.equal(d.filter((r) => r.identical).length, 0, 'no Oracle list equals the whole list of its kind (the central lists are longer)');
  const different = d.filter((r) => !r.same_relative_order).map((r) => r.field).sort();
  assert.deepEqual(different, ['current_bid', 'location', 'mileage', 'primary_damage', 'secondary_damage', 'title']);
  console.log(`source_trust: diff view has ${d.length} fields; relative order differs for ${different.join(', ')}`);
});

// ---------------------------------------------------------------- P: v_vehicle_profile_v1
test('P1 on every VIN the picked fields equal the vehicles row (and so on the 500-VIN sample); claims are the attribute rows', async () => {
  const vins = (await rows(core, `SELECT vin FROM public.vehicles ORDER BY md5(vin)`)).map((r) => r.vin);
  assert.ok(vins.length >= 500);
  const sample = new Set(vins.slice(0, 500));
  const prof = await rows(core, `SELECT vin, year, make, model, mileage, primary_damage, market_value, fields, n_fields, n_claims FROM public.v_vehicle_profile_v1`);
  assert.equal(prof.length, vins.length, 'one row per vehicle');
  const pickOf = (p, name) => (p.fields[name] ? p.fields[name].value : null);
  const wrong = [];
  let sampled = 0;
  for (const p of prof) {
    const yearPick = pickOf(p, 'year');
    const y = yearPick == null ? null : parseInt(String(yearPick).replace(/[^\d]/g, ''), 10);
    const exp = { year: Number.isFinite(y) ? y : null, make: pickOf(p, 'make'), model: pickOf(p, 'model'), mileage: pickOf(p, 'mileage'), primary_damage: pickOf(p, 'primary_damage'), market_value: pickOf(p, 'market_value') };
    for (const k of Object.keys(exp)) if ((p[k] ?? null) !== exp[k]) wrong.push(`${p.vin}.${k}: row=${p[k]} view=${exp[k]}`);
    if (sample.has(p.vin)) sampled++;
  }
  assert.deepEqual(wrong.slice(0, 20), [], `${wrong.length} field(s) differ from the vehicles row`);
  assert.equal(sampled, 500);
  // the claims are exactly the attribute rows of vehicles that exist
  const t = await one(core, `SELECT (SELECT count(*)::int FROM public.vehicle_attributes a WHERE EXISTS (SELECT 1 FROM public.vehicles v WHERE v.vin = a.vin)) AS attrs,
                                    (SELECT sum(n_claims)::int FROM public.v_vehicle_profile_v1) AS claims,
                                    (SELECT count(*)::int FROM (SELECT DISTINCT a.vin, a.name FROM public.vehicle_attributes a WHERE EXISTS (SELECT 1 FROM public.vehicles v WHERE v.vin = a.vin)) x) AS fields,
                                    (SELECT sum(n_fields)::int FROM public.v_vehicle_profile_v1) AS fields_in_view`);
  assert.equal(t.claims, t.attrs);
  assert.equal(t.fields_in_view, t.fields);
  // every field: claims sorted by rank, the pick is the first claim with a value, observed_at present
  let nf = 0;
  for (const p of prof) {
    for (const [name, f] of Object.entries(p.fields)) {
      nf++;
      const ranks = f.claims.map((c) => c.rank);
      assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), `${p.vin}/${name} claims are ordered by rank`);
      const first = f.claims.find((c) => c.value !== null && c.value !== '');
      assert.equal(f.source, first ? first.source : null, `${p.vin}/${name}`);
      assert.equal(f.value, first ? first.value : null);
      assert.ok(f.claims.every((c) => typeof c.observed_at === 'string' && /^\d{4}-\d\d-\d\dT/.test(c.observed_at)), `${p.vin}/${name} observed_at`);
    }
  }
  console.log(`profile: ${prof.length} VINs, ${nf} fields, ${t.claims} claims; headline fields equal the vehicles row on all VINs (incl. the 500-VIN sample), 0 differences`);
});

function nodes(plan, acc = []) {
  acc.push(plan);
  for (const c of plan.Plans || []) nodes(c, acc);
  return acc;
}
function assertIndexed(plan, rel, label) {
  const mine = nodes(plan).filter((n) => n['Relation Name'] === rel);
  assert.ok(mine.length > 0, `${label}: ${rel} is not scanned at all`);
  for (const n of mine) assert.ok(/Index|Bitmap/.test(n['Node Type']), `${label}: ${rel} read by ${n['Node Type']}, not an index`);
}

test('P2 EXPLAIN: vin = $1 on v_vehicle_profile_v1 and v_lots uses the indexes, as vin_models, with a custom and with a generic plan', async () => {
  const vin = (await one(models, `SELECT vin FROM public.v_vehicle_profile_v1 WHERE n_fields > 5 ORDER BY md5(vin) LIMIT 1`)).vin;
  const lotVin = (await one(models, `SELECT vin FROM public.v_lots ORDER BY md5(vin) LIMIT 1`)).vin;
  const planOf = async (c, sql, params) => (await c.query(`EXPLAIN (FORMAT JSON, COSTS OFF) ${sql}`, params)).rows[0]['QUERY PLAN'][0].Plan;
  const p1 = await planOf(models, 'SELECT * FROM public.v_vehicle_profile_v1 WHERE vin = $1', [vin]);
  assertIndexed(p1, 'vehicles', 'custom plan');
  assertIndexed(p1, 'vehicle_attributes', 'custom plan');
  await models.query('PREPARE p12_gen(text) AS SELECT * FROM public.v_vehicle_profile_v1 WHERE vin = $1');
  await models.query('SET plan_cache_mode = force_generic_plan');
  const g = (await models.query(`EXPLAIN (FORMAT JSON, COSTS OFF) EXECUTE p12_gen($1)`.replace('$1', `'${vin}'`))).rows[0]['QUERY PLAN'][0].Plan;
  await models.query('RESET plan_cache_mode');
  await models.query('DEALLOCATE p12_gen');
  assertIndexed(g, 'vehicles', 'generic plan');
  assertIndexed(g, 'vehicle_attributes', 'generic plan');
  const p2 = await planOf(models, 'SELECT * FROM public.v_lots WHERE vin = $1', [lotVin]);
  for (const rel of ['copart_lots', 'iaai_lots']) assertIndexed(p2, rel, 'v_lots');
  // and the legacy upper(vin) lookups of the Oracle now have an index each
  for (const [rel, sql] of [
    ['vehicles', 'SELECT vin FROM public.vehicles WHERE upper(vin) = upper($1)'],
    ['vehicle_attributes', 'SELECT name, value FROM public.vehicle_attributes WHERE upper(vin) = upper($1) ORDER BY name, source'],
    ['copart_lots', 'SELECT raw FROM public.copart_lots WHERE upper(vin) = upper($1) ORDER BY imported_at DESC LIMIT 1'],
    ['iaai_lots', 'SELECT raw FROM public.iaai_lots WHERE upper(vin) = upper($1) ORDER BY imported_at DESC LIMIT 1'],
  ]) {
    const pl = await planOf(core, sql, [vin]);
    const all = nodes(pl);
    const seq = all.filter((x) => x['Relation Name'] === rel && x['Node Type'] === 'Seq Scan');
    const viaIndex = all.filter((x) => /upper_vin/.test(x['Index Name'] || ''));
    assert.ok(seq.length === 0 && viaIndex.length > 0, `${rel}: ${all.map((x) => `${x['Node Type']} ${x['Index Name'] || x['Relation Name'] || ''}`)}`);
  }
  console.log('explain: v_vehicle_profile_v1 and v_lots by vin = $1 use index scans only (custom and generic plan); the four upper(vin) lookups use ix_*_upper_vin');
});

// ---------------------------------------------------------------- L: lots
test('L1 copart_sale_at and iaai_auction_at: a table of cases', async () => {
  const cs = [
    ['07/21/2026 06:00 pm GMT+4', '2026-07-21T14:00:00.000Z'],
    ['07/22/2026 12:00 am GMT+4', '2026-07-21T20:00:00.000Z'],
    ['07/22/2026 12:30 pm GMT+4', '2026-07-22T08:30:00.000Z'],
    ['09/08/2026 06:00 PM GMT+4', '2026-09-08T14:00:00.000Z'],
    ['01/05/2027 09:15 am GMT-5', '2027-01-05T14:15:00.000Z'],
    ['01/05/2027 09:15 am GMT+5:30', '2027-01-05T03:45:00.000Z'],
    [' 12/31/2026 11:59 pm GMT+0 ', '2026-12-31T23:59:00.000Z'],
    ['13/01/2026 06:00 pm GMT+4', null],
    ['02/30/2026 06:00 pm GMT+4', null],
    ['07/21/2026 13:00 pm GMT+4', null],
    ['07/21/2026 06:00 pm', null],
    ['tomorrow', null],
    ['', null],
    [null, null],
  ];
  for (const [txt, want] of cs) {
    const r = (await rows(core, 'SELECT public.copart_sale_at($1) AS t', [txt]))[0].t;
    assert.equal(r ? r.toISOString() : null, want, `copart_sale_at(${JSON.stringify(txt)})`);
  }
  const ia = [
    ['Mon Jul 20, 8:30am CDT', '2026-07-26 14:43', '2026-07-20T13:30:00.000Z'],
    ['Tue Jul 21, 10:30am CDT', '2026-07-26 14:43', '2026-07-21T15:30:00.000Z'],
    ['Tue Jul 21, 2:30pm CDT', '2026-07-26 14:43', '2026-07-21T19:30:00.000Z'],
    ['Tue Jul 21, 12:30pm CDT', '2026-07-26 14:43', '2026-07-21T17:30:00.000Z'],
    ['Mon Jan 4, 9:00am CST', '2026-12-30 10:00', '2027-01-04T15:00:00.000Z'],
    ['Tue Feb 29, 9:00am CST', '2028-02-20 10:00', '2028-02-29T15:00:00.000Z'],
    ['Fri Mar 5, 9:00am PST', '2027-03-01 10:00', '2027-03-05T17:00:00.000Z'],
    ['Wed Dec 30, 9:00am EST', '2026-01-02 10:00', null],
    ['Tue Jul 20, 8:30am CDT', '2026-07-26 14:43', null],
    ['Mon Jul 20, 8:30am XYZ', '2026-07-26 14:43', null],
    ['Mon Jul 20, 8:30', '2026-07-26 14:43', null],
    ['Mon Feb 30, 8:30am CDT', '2026-07-26 14:43', null],
    ['', '2026-07-26 14:43', null],
    [null, '2026-07-26 14:43', null],
    ['Mon Jul 20, 8:30am CDT', null, null],
  ];
  for (const [txt, ref, want] of ia) {
    const r = (await rows(core, 'SELECT public.iaai_auction_at($1, $2::timestamp) AS t', [txt, ref]))[0].t;
    assert.equal(r ? r.toISOString() : null, want, `iaai_auction_at(${JSON.stringify(txt)}, ${ref})`);
  }
  const p = await one(core, `SELECT p.provolatile, p.proconfig, p.prosecdef FROM pg_proc p WHERE p.oid = 'public.copart_sale_at(text)'::regprocedure`);
  assert.equal(p.provolatile, 'i');
  assert.ok((p.proconfig || []).includes('search_path=pg_catalog, pg_temp'));
  assert.equal(p.prosecdef, false);
  console.log(`lots: ${cs.length} Copart and ${ia.length} IAAI cases of the time functions as expected`);
});

test('L2 on the stage data: every lot has an auction time, v_open_lots equals the lots whose time is not past', async () => {
  const t = await one(core, `SELECT (SELECT count(*)::int FROM public.copart_lots) + (SELECT count(*)::int FROM public.iaai_lots) AS expected,
                                    (SELECT count(*)::int FROM public.v_lots) AS lots,
                                    (SELECT count(*)::int FROM public.v_lots WHERE auction_at IS NULL) AS unparsed,
                                    (SELECT count(*)::int FROM public.v_lots WHERE is_open) AS open_flag,
                                    (SELECT count(*)::int FROM public.v_open_lots) AS open_view,
                                    (SELECT count(*)::int FROM public.v_lots WHERE auction_at >= now()) AS open_calc,
                                    (SELECT count(*)::int FROM public.v_open_lots WHERE NOT is_open OR auction_at IS NULL OR auction_at < now()) AS bad_open`);
  assert.equal(t.lots, t.expected);
  assert.equal(t.unparsed, 0, 'every printed auction time of the stage data is understood');
  assert.equal(t.open_flag, t.open_view);
  assert.equal(t.open_view, t.open_calc);
  assert.equal(t.bad_open, 0);
  const keys = await one(core, `SELECT count(*)::int AS n FROM (SELECT source, lot_id FROM public.v_lots GROUP BY 1, 2 HAVING count(*) > 1) x`);
  assert.equal(keys.n, 0, 'one row per lot');
  console.log(`lots: ${t.lots} lots, all with an auction time, ${t.open_view} open now (the stage copy of the lots dates from July to September 2026)`);
});

// ---------------------------------------------------------------- S/L on synthetic data (scratch database, rolled back)
const fmtCopart = (d) => {
  const z = (n) => String(n).padStart(2, '0');
  const g = new Date(d.getTime() + 4 * 3600e3); // GMT+4 wall clock
  let h = g.getUTCHours();
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${z(g.getUTCMonth() + 1)}/${z(g.getUTCDate())}/${g.getUTCFullYear()} ${z(h)}:${z(g.getUTCMinutes())} ${ap} GMT+4`;
};
const fmtIaai = (d) => {
  const g = new Date(d.getTime() - 5 * 3600e3); // CDT wall clock
  let h = g.getUTCHours();
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][g.getUTCDay()]} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][g.getUTCMonth()]} ${g.getUTCDate()}, ${h}:${String(g.getUTCMinutes()).padStart(2, '0')}${ap} CDT`;
};

test('L3 (scratch, rolled back) synthetic lots: only a known future auction time is open', { skip: !SCRATCH && 'P12_SCRATCH_DB not set' }, async () => {
  await scratch.query('BEGIN');
  try {
    const now = Date.now();
    const soon = new Date(Math.round((now + 36 * 3600e3) / 60000) * 60000);
    const later = new Date(Math.round((now + 9 * 86400e3) / 60000) * 60000);
    const gone = new Date(Math.round((now - 2 * 86400e3) / 60000) * 60000);
    const ins = (vin, lot, text) => scratch.query(`INSERT INTO public.copart_lots (vin, lot_number, sale_date, raw) VALUES ($1, $2, $3, '{}'::jsonb)`, [vin, lot, text]);
    await ins('P12COPARTFUTURE01', 'f1', fmtCopart(soon));
    await ins('P12COPARTFUTURE02', 'f2', fmtCopart(later));
    await ins('P12COPARTPAST0001', 'p1', fmtCopart(gone));
    await ins('P12COPARTGARBAGE01', 'g1', 'to be announced');
    await ins('P12COPARTNULL00001', 'n1', null);
    await scratch.query(`INSERT INTO public.iaai_lots (vin, stock_number, auction_date, raw) VALUES ('P12IAAIFUTURE0001', 'i1', $1, '{}'::jsonb), ('P12IAAIPAST000001', 'i2', $2, '{}'::jsonb)`, [fmtIaai(soon), fmtIaai(gone)]);
    const open = (await rows(scratch, `SELECT vin, source, auction_at FROM public.v_open_lots WHERE vin LIKE 'P12%' ORDER BY vin`));
    assert.deepEqual(open.map((r) => r.vin), ['P12COPARTFUTURE01', 'P12COPARTFUTURE02', 'P12IAAIFUTURE0001']);
    assert.equal(open[0].auction_at.toISOString(), soon.toISOString());
    assert.equal(open[2].auction_at.toISOString(), soon.toISOString());
    const all = await rows(scratch, `SELECT vin, is_open, auction_at IS NULL AS unknown FROM public.v_lots WHERE vin LIKE 'P12%' ORDER BY vin`);
    assert.equal(all.length, 7);
    const flag = Object.fromEntries(all.map((r) => [r.vin, `${r.is_open}/${r.unknown}`]));
    assert.equal(flag.P12COPARTPAST0001, 'false/false');
    assert.equal(flag.P12COPARTGARBAGE01, 'false/true');
    assert.equal(flag.P12COPARTNULL00001, 'false/true');
    assert.equal(flag.P12IAAIPAST000001, 'false/false');
    console.log('lots: synthetic Copart and IAAI lots: the 2 near and 1 far future auctions are open, past, unparseable and missing times are not');
  } finally {
    await scratch.query('ROLLBACK');
  }
});

test('P3 (scratch, rolled back) profile semantics: order, unknown sources, empty values, disputes, VIN without attributes', { skip: !SCRATCH && 'P12_SCRATCH_DB not set' }, async () => {
  await scratch.query('BEGIN');
  try {
    const vin = 'P12PROFILETEST0001';
    await scratch.query(`INSERT INTO public.vehicles (vin, year, make) VALUES ($1, 2015, 'TOYOTA'), ('P12PROFILEBARE00001', NULL, NULL)`, [vin]);
    const attr = (name, source, value, kind, unit = null) => scratch.query(
      `INSERT INTO public.vehicle_attributes (vin, name, value, unit, field_kind, source, observed_at) VALUES ($1, $2, $3, $4, $5, $6, '2026-09-01 10:00:00')`,
      [vin, name, value, unit, kind, source]);
    await attr('make', 'copart', 'Toyota', 'specs');
    await attr('make', 'nhtsa', 'TOYOTA', 'specs');
    await attr('make', 'zzz-new-source', 'Other', 'specs');          // not in any list: rank 999, last
    await attr('mileage', 'iaai', '120,000 mi', 'market', 'mi');
    await attr('mileage', 'copart', '', 'market');                  // empty: never picked, still a claim
    await attr('mileage', 'apiauctions', '118000', 'market');       // apiauctions outranks copart and iaai in the order in force
    await attr('color', 'copart', '', 'specs');                     // only an empty claim: field exists, value null
    await attr('carfax_report', 'carfax', 'available', 'history');
    const p = await one(scratch, `SELECT * FROM public.v_vehicle_profile_v1 WHERE vin = $1`, [vin]);
    assert.equal(p.fields.make.value, 'TOYOTA');
    assert.equal(p.fields.make.source, 'nhtsa');
    assert.deepEqual(p.fields.make.claims.map((c) => c.source), ['nhtsa', 'copart', 'zzz-new-source']);
    assert.deepEqual(p.fields.make.claims.map((c) => c.rank), [1, 3, 999]);
    assert.equal(p.fields.make.disputed, true, 'Toyota and TOYOTA are the same after trim and lower-case, Other is not');
    assert.equal(p.fields.mileage.value, '118000');
    assert.equal(p.fields.mileage.source, 'apiauctions');
    assert.deepEqual(p.fields.mileage.claims.map((c) => c.source), ['apiauctions', 'copart', 'iaai']);
    assert.equal(p.fields.mileage.disputed, true);
    assert.equal(p.fields.color.value, null);
    assert.equal(p.fields.color.source, null);
    assert.equal(p.fields.color.claims.length, 1);
    assert.equal(p.fields.carfax_report.source, 'carfax');
    assert.equal(p.fields.carfax_report.field_kind, 'history');
    assert.equal(p.n_fields, 4);
    assert.equal(p.n_claims, 8);
    assert.equal(new Date(p.fields.make.observed_at).toISOString(), '2026-09-01T10:00:00.000Z', 'timestamps are read as UTC');
    const bare = await one(scratch, `SELECT * FROM public.v_vehicle_profile_v1 WHERE vin = 'P12PROFILEBARE00001'`);
    assert.deepEqual(bare.fields, {});
    assert.equal(bare.n_fields, 0);
    assert.equal(bare.last_observed_at, null);
    console.log('profile: synthetic VINs: trust order, unknown source last, empty claims never picked, disputes, empty profile all as specified');
  } finally {
    await scratch.query('ROLLBACK');
  }
});

// ---------------------------------------------------------------- G: grants
test('G1 vin_models and vin_batch read the five views and nothing else of schema public; vin_backup reads all; PUBLIC holds nothing', async () => {
  for (const [name, c] of [['vin_models', models], ['vin_batch', batch]]) {
    for (const v of VIEWS) assert.equal(await sqlstate(c.query(`SELECT 1 FROM public.${v} LIMIT 1`)), null, `${name} reads ${v}`);
  }
  // vin_backup (pg_read_all_data) reads every table and the views that call no function; it holds no EXECUTE on the two helpers, so v_lots is
  // not readable for it, which does not matter: a dump reads the tables
  for (const v of ['v_vehicle_profile_v1', 'v_source_trust_v1', 'v_source_trust_diff_v1']) assert.equal(await sqlstate(backup.query(`SELECT 1 FROM public.${v} LIMIT 1`)), null, `vin_backup reads ${v}`);
  assert.equal(await sqlstate(backup.query(`SELECT 1 FROM public.copart_lots LIMIT 1`)), null, 'vin_backup reads the lot table');
  for (const [name, c] of [['vin_models', models], ['vin_batch', batch]]) {
    for (const t of ['source_trust', 'vehicles', 'vehicle_attributes', 'users', 'spend_events', 'ai_assessments', 'collection_runs']) {
      assert.equal(await sqlstate(c.query(`SELECT 1 FROM public.${t} LIMIT 1`)), PERM, `${name} must be denied on public.${t}`);
    }
    // a view runs the functions in it with the CALLER's privileges: the two roles must be able to execute the helpers (and nothing else is granted)
    assert.equal(await sqlstate(c.query(`SELECT public.copart_sale_at('07/21/2026 06:00 pm GMT+4'), public.iaai_auction_at('Mon Jul 20, 8:30am CDT', '2026-07-26'::timestamp)`)), null, `${name} executes the helper functions`);
    assert.equal(await sqlstate(c.query(`CREATE FUNCTION public.p12_x() RETURNS int LANGUAGE sql AS 'SELECT 1'`)), PERM, `${name} cannot create functions in public`);
    // v_source_trust_v1 is a simple, auto-updatable view: the refusal here is the privilege check, not the shape of the view
    assert.equal(await sqlstate(c.query(`UPDATE public.v_source_trust_v1 SET rank = rank`)), PERM, `${name} cannot write through a view`);
    assert.notEqual(await sqlstate(c.query(`INSERT INTO public.v_open_lots (vin) VALUES ('X')`)), null, `${name} cannot insert into v_open_lots`);
    assert.equal(await sqlstate(c.query(`CREATE VIEW public.p12_x AS SELECT 1`)), PERM, `${name} cannot create objects in public`);
  }
  assert.equal(await sqlstate(models.query(`SELECT 1 FROM public.copart_lots LIMIT 1`)), PERM);
  assert.equal(await sqlstate(backup.query(`SELECT 1 FROM public.source_trust LIMIT 1`)), null, 'vin_backup (pg_read_all_data) reads the base table');
  assert.equal(await sqlstate(backup.query(`CREATE VIEW public.p12_x AS SELECT 1`)), PERM);
  // the views are reachable through the view owner only: vin_models still sees no PII column
  const pub = await rows(core, `SELECT n.nspname || '.' || c.relname AS obj, a.privilege_type AS p FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, LATERAL aclexplode(c.relacl) a
                                 WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','p') AND a.grantee = 0`);
  assert.deepEqual(pub, [], 'PUBLIC holds no privilege on any relation of public');
  const fpub = await rows(core, `SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('copart_sale_at','iaai_auction_at')
                                  AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))`);
  assert.deepEqual(fpub, [], 'PUBLIC cannot execute the helper functions');
  const own = await rows(core, `SELECT c.relname, pg_get_userbyid(c.relowner) AS owner FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
                                 AND c.relname IN ('source_trust','v_vehicle_profile_v1','v_lots','v_open_lots','v_source_trust_v1','v_source_trust_diff_v1') ORDER BY 1`);
  assert.equal(own.length, 6);
  for (const o of own) assert.equal(o.owner, 'vin_core', o.relname);
  console.log('grants: vin_models and vin_batch read 5 views, are denied on every base table incl. source_trust; they execute the two helper functions, PUBLIC cannot; owner vin_core');
});

test('G2 the contract row says public=1 and the ledger holds the five public files', async () => {
  const c = await one(core, `SELECT version FROM ops.contract WHERE name = 'public'`);
  assert.equal(c.version, 1);
  const led = await rows(core, `SELECT id FROM ops.schema_migrations WHERE "schema" = 'public' AND kind <> 'baseline' ORDER BY id`);
  assert.deepEqual(led.map((r) => r.id), ['0001_source_trust', '0002_lot_time_functions', '0003_views', '0004_upper_vin_indexes', '0005_contract']);
  assert.equal(await sqlstate(models.query(`SELECT version FROM ops.contract WHERE name = 'public'`)), null);
  const idx = await rows(core, `SELECT indexname, indisvalid FROM pg_indexes i JOIN pg_class c ON c.relname = i.indexname AND c.relnamespace = 'public'::regnamespace JOIN pg_index x ON x.indexrelid = c.oid WHERE i.schemaname = 'public' AND i.indexname LIKE 'ix\\_%\\_upper\\_vin' ORDER BY 1`);
  assert.deepEqual(idx.map((r) => r.indexname), ['ix_copart_lots_upper_vin', 'ix_iaai_lots_upper_vin', 'ix_vehicle_attributes_upper_vin', 'ix_vehicles_upper_vin']);
  assert.ok(idx.every((r) => r.indisvalid), 'all four indexes are valid');
});

// ---------------------------------------------------------------- D: data dictionary
test('D1 docs/data-dictionary.md documents every table and view of public, ops and models and every column, each with a PII class', async () => {
  assert.ok(DOC && fs.existsSync(DOC), 'P12_DICTIONARY (docs/data-dictionary.md) is missing');
  const text = fs.readFileSync(DOC, 'utf8');
  const sections = {};
  let cur = null;
  for (const line of text.split('\n')) {
    const h = /^### (\w+\.\w+)\s*$/.exec(line);
    if (h) { cur = h[1]; sections[cur] = { cols: {}, head: [] }; continue; }
    if (/^#{1,3} /.test(line)) { cur = null; continue; }
    if (!cur) continue;
    const r = /^\| `([^`]+)` \| (.*)$/.exec(line);
    if (r) sections[cur].cols[r[1]] = r[2].split('|').map((s) => s.trim());
  }
  const rel = await rows(core, `SELECT n.nspname || '.' || c.relname AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                                 WHERE n.nspname IN ('public','ops','models') AND c.relkind IN ('r','v') ORDER BY 1`);
  const want = rel.map((r) => r.rel);
  const problems = [];
  const classRe = /\b(C[0-4])\b/;
  for (const name of want) {
    const s = sections[name];
    if (!s) { problems.push(`missing section ### ${name}`); continue; }
    const [schema, table] = name.split('.');
    const cols = (await rows(core, `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`, [schema, table])).map((r) => r.column_name);
    for (const col of cols) {
      if (!s.cols[col]) problems.push(`${name}.${col} not documented`);
      else if (!s.cols[col].some((cell) => classRe.test(cell))) problems.push(`${name}.${col} has no PII class (C0..C4)`);
    }
    for (const col of Object.keys(s.cols)) if (!cols.includes(col)) problems.push(`${name}.${col} is documented but does not exist`);
  }
  for (const name of Object.keys(sections)) if (!want.includes(name)) problems.push(`section ### ${name} has no table or view`);
  assert.deepEqual(problems.slice(0, 30), [], `${problems.length} problem(s) in the data dictionary`);
  let ncols = 0;
  for (const s of Object.values(sections)) ncols += Object.keys(s.cols).length;
  console.log(`dictionary: ${want.length} relations and ${ncols} columns documented, every column with a PII class`);
});
