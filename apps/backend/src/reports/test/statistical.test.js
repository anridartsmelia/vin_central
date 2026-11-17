'use strict';
// Statistical mode in the stored report: each price module keeps its statistical counterpart (the price answer's `statistical`
// block) beside its default figure, so the full report can show either mode. In-memory store, stubbed gateway: no network, no spend.
//   node --test src/reports/test/statistical.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const { memStore, stubPort, VIN, dist } = require('./stubs');
const { ReportRunner, statTarget, statBid, statVerdict, statTimeToSell, statDeal } = dist('reports/report-runner');
const { ReportsService } = dist('reports/reports.service');
const { MODULE_IDS } = dist('reports/report-catalog');

const EXPERT = { id: 7, email: 'expert@test.invalid', role: 'expert', name: null };
const ALL = MODULE_IDS.filter((m) => m !== 'price.methods');
const body = (extra = {}) => ({ vin: VIN, modules: ALL, lang: 'en', ...extra });

/** The block's shape as vinprice/statistical.py sends it (trimmed to what the report reads). */
const STAT = {
  ok: true, mode: 'statistical', resale_ok: true, families: ['statistical', 'baseline'], acceptance_date: '2026-10-19',
  targets: {
    resale: { ok: true, champion: { approach: 'engine', family: 'statistical', role: 'engine', at_sale: { q: { median: 6010, q10: 5100, q90: 6900 } } }, sale: { date: '2027-01-13' } },
    new: { ok: true, champion: { approach: 'hedonic_ols', family: 'statistical', median: 23500, q: { q10: 21000, q90: 26000 } }, identity: { thin: true } },
    auction: { ok: true, champion: { approach: 'hedonic_noretail', family: 'statistical', median: 1250 } },
  },
  max_bid: { usable: false, max_bid: null, before_repair: 2550, months_to_sell: 2.7, resale_basis: 'at_sale',
             components: { margin: 721, resale_central: 6010, landed_cost: 1746, risk_buffer: 493 },
             blocking: ['No repair figure: VIN Central has none for this car and none was entered.'] },
  deal: { ok: true, expected_profit: 1267, p_profit: 0.82, verdict: { code: 'needs_repair', sentence: 'Before repairs this car typically makes $2,044.' } },
  caveats: [{ code: 'statistical_mode', text: 'Statistical mode.' }],
  methods: {
    resale: { approach: 'engine', family: 'statistical', role: 'engine', accuracy: { source: 'backtest' } },
    new: { approach: 'hedonic_ols', family: 'statistical' }, auction: { approach: 'hedonic_noretail', family: 'statistical' },
    time_to_sell: { approach: 'duration', family: 'statistical', formula: ['h(t) = ...'] },
    max_bid: { approach: 'maxbid', family: 'statistical' }, deal: { approach: 'deal', family: 'statistical' },
  },
  math: { resale: { kind: 'engine', figure: 6010 }, new: { kind: 'summary', median: 23500 }, auction: { kind: 'summary', median: 1250 },
          time_to_sell: { ok: true, value: 2.7368 }, max_bid: { lines: [], formula: ['max_bid = ...'] }, deal: { formula: ['profit = ...'] } },
};

function setup(o) {
  const store = memStore();
  const port = stubPort(o);
  const runner = new ReportRunner(store, port);
  return { store, port, runner, svc: new ReportsService(store, port, runner) };
}

test('each price module stores its statistical counterpart, in the default shape, from one shared price answer', async () => {
  const { svc, runner, port } = setup({ statistical: STAT });
  const out = await svc.create(EXPERT, body());
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  const res = r.results['price.resale'].statistical;
  assert.equal(res.ok, true);
  assert.deepEqual([res.p50, res.p10, res.p90, res.expected_sale_date, res.family], [6010, 5100, 6900, '2027-01-13', 'statistical']);
  assert.equal(res.method.approach, 'engine');
  assert.equal(res.math.kind, 'engine');
  assert.ok(Array.isArray(res.statuses), 'the price formula\'s statuses travel with the resale for its working');
  assert.equal(r.results['price.resale'].p50, 6410, 'the default figure is unchanged');
  assert.equal(r.results['price.new'].statistical.p50, 23500);
  assert.equal(r.results['price.new'].statistical.thin, true);
  assert.equal(r.results['price.auction'].statistical.p50, 1250);
  assert.equal(r.results['price.time_to_sell'].statistical.months, 2.7);
  assert.equal(r.results['price.profit'].statistical.deal.expected_profit, 1267);
  assert.equal(r.results['price.profit'].deal.expected_profit, 900, 'the default deal is unchanged');
  // no repair entered: the statistical bid is the bid before repairs, as the default one
  const bid = r.results['price.bid_limit'].statistical;
  assert.deepEqual([bid.ok, bid.usable, bid.max_bid, bid.basis], [true, true, 2550, 'before_repairs']);
  assert.equal(bid.components.resale, 6010, 'resale_central is named resale, as in the default bid');
  const v = r.results['price.verdict'].statistical.verdict;
  assert.deepEqual([v.call, v.headline_code, v.max_bid], ['bid', 'bid_up_to', 2550]);
  assert.ok(v.reason_codes.some((x) => x.code === 'statistical_deal'));
  assert.equal(r.results['price.verdict'].verdict.max_bid, 2128, 'the default verdict is unchanged');
  assert.equal(port.calls.gateway.filter((x) => x === 'lab.vinprice').length, 1, 'one price answer per report');
});

test('a lab with no statistical block: nothing is stored for it and nothing else changes', async () => {
  const { svc, runner } = setup({});
  const out = await svc.create(EXPERT, body());
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  for (const id of ['price.resale', 'price.new', 'price.auction', 'price.time_to_sell', 'price.profit', 'price.verdict', 'price.bid_limit']) {
    assert.equal(r.results[id].statistical, null, id);
  }
  assert.equal(r.modules['price.verdict'].status, 'done');
});

test('verdict and bid limit alone: the late pass asks the price answer once, after their default figures are stored', async () => {
  const { svc, runner, port } = setup({ statistical: STAT });
  const out = await svc.create(EXPERT, body({ modules: ['facts.vehicle', 'price.verdict', 'price.bid_limit'] }));
  await runner.idle();
  const r = await svc.get(EXPERT, out.body.id);
  assert.equal(r.results['price.bid_limit'].statistical.max_bid, 2550);
  assert.equal(r.results['price.verdict'].statistical.verdict.headline_code, 'bid_up_to');
  assert.equal(port.calls.gateway.filter((x) => x === 'lab.vinprice').length, 1);
});

test('the statistical parts: refusals, a wrong family, an entered repair and a live bid above the limit', () => {
  assert.equal(statTarget(undefined, 'resale'), null, 'no block');
  assert.deepEqual(statTarget({ ok: false, reason: 'no data' }, 'resale'), { ok: false, reason: 'no data' });
  const noNew = statTarget({ ...STAT, targets: { ...STAT.targets, new: { ok: false, reason: 'not available in statistical mode' } } }, 'new');
  assert.equal(noNew.ok, false);
  assert.equal(noNew.reason, 'not available in statistical mode');
  const ml = statTarget({ ...STAT, targets: { ...STAT.targets, resale: { ok: true, champion: { approach: 'gbm', family: 'ml', median: 1 } } } }, 'resale');
  assert.equal(ml.ok, false, 'a figure from a family outside statistical mode is never stored');
  // a repair was entered: the lab's own usable limit is kept
  const withRepair = statBid({ ...STAT, max_bid: { ...STAT.max_bid, usable: true, max_bid: 1550 } }, 1000);
  assert.deepEqual([withRepair.usable, withRepair.max_bid, withRepair.repair_usd], [true, 1550, 1000]);
  assert.equal(statBid({ ...STAT, max_bid: { ...STAT.max_bid, before_repair: null } }, null).usable, false);
  const live = { present: true, decision_use: 'used', amount_seen_usd: 3000 };
  assert.equal(statVerdict(STAT, null, live).verdict.headline_code, 'walk_away');
  assert.equal(statVerdict(STAT, null, { ...live, decision_use: 'stale' }).verdict.headline_code, 'bid_up_to', 'a bid not used is not acted on');
  assert.equal(statVerdict({ ...STAT, max_bid: { ...STAT.max_bid, before_repair: -100 } }, null, null).verdict.headline_code, 'no_bid');
  assert.equal(statTimeToSell({ ...STAT, max_bid: {}, math: { ...STAT.math, time_to_sell: { value: 3.04 } } }).months, 3);
  assert.equal(statDeal({ ...STAT, deal: { ok: false, reason: 'no auction price' } }).ok, false);
});
