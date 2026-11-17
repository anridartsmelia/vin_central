/**
 * Unit tests for the dealers module, against the compiled output.
 *
 *   npm test          (builds, then runs node --test; no extra dependencies)
 *
 * The database is a fake that records every query, so these check what the
 * module sends to Postgres (bind parameters, never interpolated input) and
 * what it answers when the pipeline's tables are absent or malformed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { BadRequestException, NotFoundException } = require('@nestjs/common');
const q = require('../dist/dealers/dealers.query');
const { DealersService } = require('../dist/dealers/dealers.service');

// ---------------------------------------------------------------- fake DataSource

/**
 * tables: names that "exist". handlers: [regex, rows | (sql, params) => rows].
 * The first handler whose regex matches the SQL answers; unmatched queries return [].
 */
function fakeDb(tables, handlers = []) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/to_regclass/.test(sql)) {
        return params[0].filter((n) => tables.includes(n)).map((name) => ({ name }));
      }
      for (const [re, out] of handlers) {
        if (re.test(sql)) {
          if (out instanceof Error) throw out;
          return typeof out === 'function' ? out(sql, params) : out;
        }
      }
      return [];
    },
  };
}
const config = (env = {}) => ({ get: (k, d) => (k in env ? env[k] : d) });
const service = (db, env) => new DealersService(db, config(env));
const ALL = [...q.DEALER_TABLES];

// ---------------------------------------------------------------- pure helpers

test('parseSort: default is score descending, nulls last, dealer_id tiebreak', () => {
  const s = q.parseSort(undefined);
  assert.equal(s.sql, 'p.score DESC NULLS LAST, p.dealer_id ASC');
  assert.deepEqual(s.keys, ['-score']);
});

test('parseSort: "-x", "x:desc", "x", "x:asc" and several keys', () => {
  assert.match(q.parseSort('name:desc').sql, /^lower\(p\.name\) DESC/);
  assert.match(q.parseSort('name').sql, /^lower\(p\.name\) ASC/);
  assert.match(q.parseSort('-buys_90d').sql, /^p\.buys_90d DESC/);
  const multi = q.parseSort('-buys_90d,city:asc');
  assert.deepEqual(multi.keys, ['-buys_90d', 'city']);
  assert.equal(multi.sql, 'p.buys_90d DESC NULLS LAST, lower(p.city) ASC NULLS LAST, p.dealer_id ASC');
  assert.equal(q.parseSort('dealer_id').sql, 'p.dealer_id ASC NULLS LAST');
});

test('parseSort: unknown fields and injection attempts are rejected', () => {
  for (const bad of ['password', 'score;drop table users', 'score desc', '1', 'p.score']) {
    assert.throws(() => q.parseSort(bad), q.InvalidQueryError, bad);
  }
});

test('parsePaging clamps page and size', () => {
  assert.deepEqual(q.parsePaging(undefined, undefined), { page: 1, size: 50, offset: 0 });
  assert.deepEqual(q.parsePaging('3', '20'), { page: 3, size: 20, offset: 40 });
  assert.deepEqual(q.parsePaging('0', '100000'), { page: 1, size: 200, offset: 0 });
  assert.deepEqual(q.parsePaging('-2', 'abc'), { page: 1, size: 50, offset: 0 });
  assert.deepEqual(q.parsePaging(['2', '9'], ['10']), { page: 2, size: 10, offset: 10 });
});

test('escapeLike escapes %, _ and backslash', () => {
  assert.equal(q.escapeLike('50%_a\\b'), '50\\%\\_a\\\\b');
});

test('buildDealerFilters: user text only ever becomes a bind parameter', () => {
  const evil = "x' OR 1=1; --";
  const f = q.buildDealerFilters({
    search: evil, city: 'Tbilisi, Rustavi', status: ['active', 'slowing'],
    segment: 'volume', manager: 'NINO.B',
  });
  assert.ok(!f.where.includes(evil));
  assert.ok(!f.where.includes('Tbilisi'));
  assert.equal(f.params[0], `%${evil}%`);
  assert.deepEqual(f.params[1], ['tbilisi', 'rustavi']);
  assert.deepEqual(f.params[2], ['active', 'slowing']);
  assert.deepEqual(f.params[3], ['volume']);
  assert.deepEqual(f.params[4], ['nino.b']);
  assert.match(f.where, /^WHERE \(p\.name ILIKE \$1 ESCAPE '\\' OR p\.dealer_id ILIKE \$1/);
  assert.match(f.where, /lower\(p\.manager_login\) = ANY\(\$5::text\[\]\)/);
});

test('buildDealerFilters: empty filters give no WHERE; bad status is rejected', () => {
  assert.deepEqual(q.buildDealerFilters({ search: '  ', city: '' }), { where: '', params: [] });
  assert.throws(() => q.buildDealerFilters({ status: 'deleted' }), q.InvalidQueryError);
});

test('buildDealerFilters: search is trimmed and capped', () => {
  const f = q.buildDealerFilters({ search: '  ' + 'a'.repeat(500) + '  ' });
  assert.equal(f.params[0].length, q.SEARCH_MAX_LEN + 2);
});

test('safeSchema accepts plain identifiers only', () => {
  assert.equal(q.safeSchema('dealers_devcheck'), 'dealers_devcheck');
  assert.equal(q.safeSchema('public"; drop'), 'public');
  assert.equal(q.safeSchema(undefined), 'public');
  assert.equal(q.safeSchema('Upper'), 'public');
});

// ---------------------------------------------------------------- service: tables absent

test('every route answers available:false with a reason when no table exists', async () => {
  const s = service(fakeDb([]));
  const list = await s.list({});
  assert.equal(list.available, false);
  assert.match(list.reason, /dealer_profiles does not exist.*demandlab\.dealers\.nightly/);
  assert.deepEqual(list.items, []);
  assert.equal(list.total, 0);

  const meta = await s.meta();
  assert.equal(meta.available, false);
  assert.equal(meta.n_dealers, 0);
  assert.deepEqual(meta.segments, []);

  for (const r of [
    await s.profile('GE1'), await s.recommendations('GE1'), await s.lots('GE1'),
    await s.brief('GE1'), await s.segments(), await s.evaluation(), await s.unit('TOYOTA CAMRY XV70'),
  ]) {
    assert.equal(r.available, false);
    assert.equal(typeof r.reason, 'string');
  }
  assert.deepEqual((await s.lots('GE1')).items, []);
  assert.equal((await s.brief('GE1')).brief, null);
});

test('a bad sort is a 400 even before the tables exist', async () => {
  await assert.rejects(() => service(fakeDb([])).list({ sort: 'password' }), BadRequestException);
  await assert.rejects(() => service(fakeDb(ALL)).list({ status: 'gone' }), BadRequestException);
});

test('a table missing a contract column answers available:false, not a 500', async () => {
  const err = Object.assign(new Error('column p.buys_90d does not exist'), { code: '42703' });
  const s = service(fakeDb(ALL, [[/count\(\*\)::int AS n FROM/, err]]));
  const r = await s.list({});
  assert.equal(r.available, false);
  assert.match(r.reason, /buys_90d/);
});

test('other database errors still propagate', async () => {
  const err = Object.assign(new Error('connection reset'), { code: '08006' });
  const s = service(fakeDb(ALL, [[/count\(\*\)/, err]]));
  await assert.rejects(() => s.list({}), /connection reset/);
});

// ---------------------------------------------------------------- service: tables present

test('list: filters, order, LIMIT/OFFSET all go through binds', async () => {
  const db = fakeDb(ALL, [
    [/count\(\*\)::int AS n FROM/, [{ n: 123 }]],
    [/jsonb_build_object\(\s*'dealer_id'/, [{ r: { dealer_id: 'GE1319', name: 'A' } }]],
  ]);
  const r = await service(db).list({ search: 'cam', status: 'active', sort: '-buys_90d', page: '3', size: '10' });
  assert.equal(r.available, true);
  assert.equal(r.total, 123);
  assert.deepEqual(r.items, [{ dealer_id: 'GE1319', name: 'A' }]);
  assert.equal(r.page, 3);
  assert.equal(r.size, 10);
  assert.equal(r.sort, '-buys_90d');
  const sel = db.calls.find((c) => /LIMIT/.test(c.sql));
  assert.match(sel.sql, /FROM "public"\."dealer_profiles" p/);
  assert.match(sel.sql, /ORDER BY p\.buys_90d DESC NULLS LAST, p\.dealer_id ASC/);
  assert.match(sel.sql, /LIMIT \$3 OFFSET \$4/);
  assert.deepEqual(sel.params, ['%cam%', ['active'], 10, 20]);
});

test('DEALERS_SCHEMA qualifies every table', async () => {
  const db = fakeDb(ALL, [[/count/, [{ n: 0 }]]]);
  await service(db, { DEALERS_SCHEMA: 'dealers_devcheck' }).list({});
  assert.ok(db.calls.filter((c) => /dealer_profiles/.test(c.sql) && !/to_regclass/.test(c.sql))
    .every((c) => c.sql.includes('"dealers_devcheck"."dealer_profiles"')));
  const reg = db.calls.find((c) => /to_regclass/.test(c.sql));
  assert.equal(reg.params[1], 'dealers_devcheck');
});

test('profile: 404 for an unknown dealer, row (+available) for a known one', async () => {
  await assert.rejects(() => service(fakeDb(ALL)).profile('GE404'), NotFoundException);
  const row = { dealer_id: 'GE1319', name: 'Dealer', profile: { taste: {} }, score: 71.5 };
  const db = fakeDb(ALL, [[/to_jsonb\(p\)/, [{ r: row }]]]);
  const r = await service(db).profile(' ge1319 ');
  assert.deepEqual(r, { available: true, ...row });
  assert.deepEqual(db.calls.at(-1).params, ['ge1319']);
});

test('recommendations: resolves the id through the profile, 404 when unknown', async () => {
  await assert.rejects(() => service(fakeDb(ALL)).recommendations('GE404'), NotFoundException);
  const db = fakeDb(ALL, [
    [/to_jsonb\(p\)/, [{ r: { dealer_id: 'GE1319' } }]],
    [/dealer_recommendations/, [
      { r: { rank: 1, unit: 'a', computed_at: '2026-10-20T01:00:00+00:00' } },
      { r: { rank: 2, unit: 'b', computed_at: '2026-10-20T02:00:00+00:00' } },
    ]],
  ]);
  const r = await service(db).recommendations('ge1319');
  assert.equal(r.dealer_id, 'GE1319');
  assert.equal(r.items.length, 2);
  assert.equal(r.computed_at, '2026-10-20T02:00:00+00:00');
  assert.deepEqual(db.calls.at(-1).params, ['GE1319']);
});

test('recommendations work without the profiles table (no 404 check possible)', async () => {
  const db = fakeDb(['dealer_recommendations'], [[/dealer_recommendations/, [{ r: { rank: 1 } }]]]);
  const r = await service(db).recommendations('GE7');
  assert.equal(r.available, true);
  assert.equal(r.items.length, 1);
});

test('brief: null when the dealer has none this week', async () => {
  const db = fakeDb(ALL, [[/to_jsonb\(p\)/, [{ r: { dealer_id: 'GE1' } }]]]);
  const r = await service(db).brief('GE1');
  assert.deepEqual(r, { available: true, dealer_id: 'GE1', brief: null });
});

test('meta: falls back to profile segments when dealer_segments is absent', async () => {
  const db = fakeDb(['dealer_profiles'], [
    [/max\(computed_at\) AS computed_at, count/, [{ computed_at: '2026-10-20', n: 2 }]],
    [/GROUP BY status/, [{ status: 'active', n: 2 }]],
    [/'segment', segment/, [{ r: { segment: 'volume', n_dealers: 2 } }]],
  ]);
  const r = await service(db).meta();
  assert.equal(r.available, true);
  assert.equal(r.n_dealers, 2);
  assert.deepEqual(r.status_counts, { active: 2 });
  assert.deepEqual(r.segments, [{ segment: 'volume', n_dealers: 2 }]);
  assert.equal(r.eval_summary, null);
  assert.equal(r.lots_as_of, null);
});

test('unit: 404 when the unit is unknown everywhere; counts only, never names', async () => {
  const none = fakeDb(ALL, [[/count\(\*\)::int AS n FROM/, [{ n: 0 }]]]);
  await assert.rejects(() => service(none).unit('NOPE'), NotFoundException);

  const rating = { unit: 'U1', make: 'Toyota', model: 'Camry', rating: 4.1, n_sales: 50 };
  const db = fakeDb(ALL, [
    [/to_jsonb\(u\)/, [{ r: rating }]],
    [/AS position/, [{ position: 3, of: 40 }]],
    [/count\(\*\)::int AS n FROM/, [{ n: 17 }]],
    [/'unit', e->>'unit'/, [{ r: { unit: 'U2', n_dealers: 9 } }]],
  ]);
  const r = await service(db).unit('U1');
  assert.equal(r.available, true);
  assert.deepEqual(r.rank, { position: 3, of: 40 });
  assert.equal(r.who_buys.dealers_with_unit_in_top_units, 17);
  assert.deepEqual(r.related.co_bought, [{ unit: 'U2', n_dealers: 9 }]);
  assert.match(r.outcomes.margin_note, /before repair/);
  const contains = db.calls.find((c) => /@> \$1::jsonb/.test(c.sql));
  assert.deepEqual(JSON.parse(contains.params[0]), [{ unit: 'U1' }]);
  assert.ok(!JSON.stringify(r).includes('"name"'));
});
