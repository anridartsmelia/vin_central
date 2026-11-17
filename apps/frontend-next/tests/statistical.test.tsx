import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { VinPrice, VpApproach, VpChainMath, VpHedonicMath, VpStatistical, VpTarget } from '../src/api/client';
import { fromVinPrice } from '../src/features/car/buyView';
import {
  DEFAULT_PRICE_MODE, STAT_FAMILIES, isStatistical, priceModeKey, readPriceMode, statInfo, statisticalAnswer, withStat,
  writePriceMode,
} from '../src/features/car/priceMode';
import ModeSwitch from '../src/features/car/ModeSwitch';
import { ChainSteps, HedonicMath, StatMathSheet, accuracyLine, fallbackText, methodLine } from '../src/features/car/StatMath';
import { KA } from '../src/features/car/i18n/statistical.ka';
import { LangProvider } from '../src/kit/i18n';
import { buildKa } from '../src/i18n';

/**
 * Statistical mode on the Car page (2026-10-26): the per-user switch, the answer it shows (never a
 * machine-learning figure), "Show the math" with the golden Camry's numbers, and Georgian for every word.
 * No DOM: components render to text (renderToStaticMarkup), like the other component tests.
 */
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, String(v)); },
           removeItem: (k: string) => { m.delete(k); } };
}
afterEach(() => vi.unstubAllGlobals());

// ---- fixtures: one answer as the server sends it (trimmed to what the car page reads) ----------
const q = (m: number) => ({ q05: m * 0.8, q10: m * 0.85, q25: m * 0.93, q50: m, q75: m * 1.07, q90: m * 1.15, q95: m * 1.2 });
const price = (m: number) => ({ median: m, q: q(m), ranges: { '50': [m * 0.93, m * 1.07], '80': [m * 0.85, m * 1.15], '90': [m * 0.8, m * 1.2] } as Record<'50' | '80' | '90', [number, number]> });
const bt = (rank: number, crps: number, mape: number) => ({ rank, crps, mape, mdape: mape, bias: 0, cov50: 0.5, cov80: 0.78, cov90: 0.88, n: 59271, vs_leader: null, vs_baseline: null });
const approach = (a: string, family: string, m: number, rank: number): VpApproach => ({
  approach: a, family, runs_here: true, applicable: true, ...price(m), at_sale: price(m - 300), at_arrival: price(m - 100),
  backtest: bt(rank, 1000 + rank * 20, 0.12 + rank / 100) });
const SALE = { days: 177, months: 5.8, n: 7510, window_end: '2026-10-12', source: 'company sales', date: '2027-01-14', auction_date: '2026-07-21' };
const IDENTITY = { unit: 'TOYOTA Camry [XV50]', generation: 'XV50', make: 'TOYOTA', model: 'Camry', fuel: 'petrol', drive: 'fwd', customs: 'uncleared', unit_sales: 1200, engine_fits_unit: true };

function resale(champ: VpApproach, approaches: VpApproach[]): VpTarget {
  return { target: 'resale', ok: true, approaches, identity: IDENTITY, sale: SALE,
           champion: { approach: champ.approach, family: champ.family, why: 'x', is_leader: champ.approach === 'blend',
                       median: champ.median!, q: champ.q!, ranges: champ.ranges!, at_sale: champ.at_sale, at_arrival: champ.at_arrival,
                       backtest: champ.backtest },
           path: { months: ['2026-10-19'], engine_is_hedonic_fallback: false } };
}
function bid(central: number) {
  return { max_bid: central - 3000, usable: true, before_repair: central - 1500, months_to_sell: 2.7,
           components: { resale_central: central, resale_low: central - 400, landed_cost: 1746, repair: 1500, repair_contingency: 500,
                         carrying_cost: 0, holding_cost: 500, margin: Math.round(central * 0.12), risk_buffer: 400 },
           holding: { cost: 500, months: 5.8, span: 'auction to sale', rate: 0.18, in_bid: false, note: '' },
           policy: { capital_rate: 0.18, margin_pct: 0.12, risk_factor: 1, repair_contingency: 500, carry_in_bid: false } };
}
const deal = (r: string, a: string) => ({ ok: true, repair_known: true, profit_median: 1010, expected_profit: 1091, profit_q10: 200, profit_q90: 1800,
  p_profit: 0.91, draws: 20000, resale_at_sale: { mean: 5900, median: 5885, from: r, date: '2027-01-14', days: 177 },
  auction: { mean: 1100, median: 1100, from: a, forecast_median: 1100 }, landed_cost: 1746, repair: 1500, repair_contingency: 500,
  rough: [], verdict: { code: 'profit' as const, sentence: '' } });

/** The golden Camry as statistical.chain_math sends it (Logic v1.5 section 6.5). */
export const GOLDEN: VpChainMath = {
  unit: 'TOYOTA Camry [XV50]',
  fit: { n: 0, months: 0, first: null, last: null, b1_pct: -0.89, b2_pct: 6.56, dep_pct: -9.4, sigma_pct: 13.9 },
  base: { from: '2026-02-15', to: '2026-08-14', n: 93, mileage: 131000, year: 2016, s1: 7567.05 },
  car: { mileage: 180000, year: 2015 },
  s2: { delta_km: 49000, delta_year: -1, km_pct: -4.361, year_pct: -6.56, multiplier: 0.95639 * 0.9344, value_raw: 6762.30, value: 6762.30, floor: null, floor_applied: false },
  s3: { h_months: 6, dep_pct_year: -9.4, multiplier: 0.951840, over_pct: -4.816, value: 6436.63 },
  range: { z: 0.67, sigma_pct: 13.9, lo: 5864.25, hi: 7064.87 },
};

function answer(stat: Partial<VpStatistical> | null = {}): VinPrice {
  const blend = approach('blend', 'ml', 6200, 1), engine = approach('engine', 'statistical', 6185, 3);
  const hedonic = approach('hedonic', 'statistical', 6250, 2), gbm = approach('gbm', 'ml', 6100, 4);
  const knn = approach('knn_noretail', 'statistical', 1100, 1);
  const auction: VpTarget = { target: 'auction', ok: true, approaches: [knn],
    champion: { approach: 'knn_noretail', family: 'statistical', why: '', is_leader: true, ...price(1100), backtest: bt(1, 300, 0.4) } };
  const statTargets = { resale: { ...resale(engine, [engine, hedonic]), champion: { ...resale(engine, [engine]).champion!, role: 'engine', fallback: null } },
                        auction };
  return {
    ok: true, as_of: '2026-10-26', car: { vin: '4T1BF1FK2EU336816', make: 'TOYOTA', model: 'Camry', year: 2014 },
    provenance: {}, statuses: [], price_engine_coverage: { covered: true, code: null, still_priced: true, headline: '', reason: null },
    targets: { resale: resale(blend, [blend, engine, hedonic, gbm]), auction }, repair: { value: 1500, source: 'you entered it' },
    max_bid: bid(blend.at_sale!.median) as VinPrice['max_bid'], deal: deal('blend', 'knn_noretail'),
    statistical: stat === null ? undefined : {
      ok: true, mode: 'statistical', resale_ok: true, families: ['baseline', 'statistical'], acceptance_date: '2026-10-19',
      targets: statTargets, max_bid: bid(engine.at_sale!.median) as VinPrice['max_bid'], deal: deal('engine', 'knn_noretail'), caveats: [],
      methods: {
        resale: { approach: 'engine', family: 'statistical', role: 'engine', fallback: null,
                  accuracy: { source: 'backtest', computed_at: '2026-10-19', mape: 0.13, cov80: 0.74, n: 59271, crps: 1138 } },
        time_to_sell: { approach: 'duration', family: 'statistical', role: 'hazard', accuracy: { source: 'none', note: 'x' } },
        max_bid: { approach: 'maxbid', family: 'arithmetic', role: 'arithmetic', accuracy: { source: 'none', note: 'x' } },
        deal: { approach: 'deal', family: 'arithmetic', role: 'simulation', accuracy: { source: 'none', note: 'x' } },
      },
      math: { resale: { kind: 'engine', approach: 'engine', sale: GOLDEN, reference_6m: GOLDEN, sale_date: '2027-01-14', figure: 6437, q25: 5864, matches_figure: true } },
      ...stat,
    },
  } as VinPrice;
}

// ---- the switch -------------------------------------------------------------------------------------
describe('the per-user switch', () => {
  it('defaults to the AI blend, so nothing changes for anyone who never switches', () => {
    expect(DEFAULT_PRICE_MODE).toBe('blend');
    vi.stubGlobal('window', { localStorage: fakeStorage() });
    expect(readPriceMode(7)).toBe('blend');
  });
  it('remembers the choice per user, in a vp.* key', () => {
    const s = fakeStorage();
    vi.stubGlobal('window', { localStorage: s });
    expect(writePriceMode(7, 'statistical')).toBe(true);
    expect(readPriceMode(7)).toBe('statistical');
    expect(readPriceMode(8)).toBe('blend');
    expect(priceModeKey(7)).toBe('vp.car.priceMode.7');
    expect(priceModeKey(null)).toBe('vp.car.priceMode.anon');
    expect([...s.m.keys()]).toEqual(['vp.car.priceMode.7']);
  });
  it('ignores a value it does not know, and survives a storage that throws', () => {
    vi.stubGlobal('window', { localStorage: fakeStorage({ 'vp.car.priceMode.7': 'gbm' }) });
    expect(readPriceMode(7)).toBe('blend');
    const boom = () => { throw new Error('SecurityError'); };
    vi.stubGlobal('window', { localStorage: { getItem: boom, setItem: boom, removeItem: boom } });
    expect(readPriceMode(7)).toBe('blend');
    expect(writePriceMode(7, 'statistical')).toBe(false);
  });
  it('renders both choices, marks the chosen one and links the Learn page', () => {
    const h = html(<ModeSwitch mode="statistical" onMode={() => {}} />);
    expect(h).toContain('AI blend');
    expect(h).toContain('Statistical (formula only)');
    expect(h).toMatch(/aria-checked="true"[^>]*>Statistical \(formula only\)/);
    expect(h).toContain('href="#/learn/calc"');
    expect(h).toContain('no machine learning');
    expect(html(<ModeSwitch mode="blend" onMode={() => {}} />)).toMatch(/aria-checked="true"[^>]*>AI blend/);
  });
});

// ---- the answer ---------------------------------------------------------------------------------------
describe('the statistical answer', () => {
  it('replaces every figure the car page reads, and keeps the default answer untouched', () => {
    const r = answer();
    const s = statisticalAnswer(r)!;
    expect(s.targets?.resale?.champion?.approach).toBe('engine');
    expect(s.max_bid?.components?.resale_central).toBe(5885);
    expect(s.deal?.resale_at_sale?.from).toBe('engine');
    expect(r.targets?.resale?.champion?.approach).toBe('blend');
    const v = withStat(fromVinPrice(s, { repairState: 'given' }), statInfo(r))!;
    expect(v.resale.championApproach).toBe('engine');
    expect(v.bid.resale).toBe(5885);
    expect(v.stat?.resaleRole).toBe('engine');
    for (const t of ['resale', 'new', 'auction'] as const) {
      for (const row of v.methods[t]) expect(STAT_FAMILIES).toContain(row.family);
    }
    expect(fromVinPrice(r, { repairState: 'given' }).stat).toBeUndefined();
  });
  it('is never built from a block that carries a machine-learning figure, nor from no block', () => {
    const bad = answer();
    bad.statistical!.targets!.resale!.champion!.family = 'ml';
    expect(isStatistical(bad.statistical!)).toBe(false);
    expect(statisticalAnswer(bad)).toBeNull();
    const listed = answer();
    listed.statistical!.targets!.resale!.approaches!.push(approach('gbm', 'ml', 6100, 4));
    expect(statisticalAnswer(listed)).toBeNull();
    expect(statisticalAnswer(answer(null))).toBeNull();
    expect(statisticalAnswer(answer({ ok: false }))).toBeNull();
  });
});

// ---- the math -----------------------------------------------------------------------------------------
describe('Show the math', () => {
  it('lays out the golden Camry: s1 $7,567 -> s2 $6,762 -> s3 $6,437, range $5,864 - $7,065', () => {
    const h = html(<ChainSteps m={GOLDEN} />);
    for (const s of ['$7,567', '$6,762', '$6,437', '$5,864', '$7,065', '−0.89%', '+6.56%', '−9.4%', '13.9%', '93 sales',
                     '131,000 km', '49,000 km more than the typical car', '1 year(s) older than the typical car', '−4.36%', '−6.56%']) {
      expect(h).toContain(s);
    }
    expect(h).toContain('$7,567 × 0.9564 × 0.9344 = $6,762');
    expect(h).toContain('(6.00/12) = $6,437');
    expect(h).not.toMatch(/undefined|NaN/);
  });
  it('the sheet names the method and its measured accuracy for each figure, and never prints undefined', () => {
    const r = answer();
    const v = withStat(fromVinPrice(statisticalAnswer(r)!, { repairState: 'given' }), statInfo(r))!;
    const h = html(<StatMathSheet v={v} />);
    expect(h).toContain('Made by: Price formula · typical miss 13%, 8 in 10 range caught 74 in 100, tested on 59,271');
    expect(h).toContain('No machine learning is used.');
    expect(h).toContain('This is the figure on the page.');
    expect(h).toContain('href="#/learn/calc"');
    expect(h).not.toMatch(/undefined|NaN|\[object Object\]/);
  });
  it('the price regression fallback says why the formula refused the car, with its counts, and lists its terms', () => {
    const hm: VpHedonicMath = {
      kind: 'hedonic', approach: 'hedonic', intercept_log: 9.1, base_level: 8955, log_sum: 8.9, check_log: 8.9, exp_log_sum: 7332,
      terms: [{ term: 'age', kind: 'number', log: -0.2, pct: -18.1, years: 7.2 },
              { term: 'mileage', kind: 'number', log: -0.05, pct: -4.9, km: 138595, imputed: false },
              { term: 'unit', kind: 'level', log: 0.02, pct: 2.0, level: 'CHEVROLET Bolt EV', seen: true }],
      calibration: { band: 2, band_months: '4+', source: 'forecast errors', median_shift_log: -0.01 },
      median: 7259, q10: 6100, q25: 6700, q90: 8600, window_months: 36, alpha: 1, origin: '2026-10-13', date: '2027-01-14',
      figure: 7259, matches_figure: true };
    const fb = { code: 'thin_data', reason: null, detail: { sales: 3, months: 3, base_rows: 1 } };
    const h = html(<HedonicMath m={hm} fallback={fb} />);
    expect(h).toContain('so the price regression prices it: the statistical fallback');
    expect(h).toContain('Too few sales of this model and generation: 3 over 3 months, 1 in the last 6.');
    expect(h).toContain('Age at the sale date');
    expect(h).toContain('−18.1%');
    expect(h).toContain('$7,259');
    expect(fallbackText({ code: 'invalid_input', reason: null }, { t: (s) => s, tp: (s) => s, lang: 'en' })).toContain('year and the mileage');
  });
  it('a method line for a figure with no backtest says it was not tested as a whole', () => {
    const x = { t: (s: string) => s, tp: (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k) => String(v[k])), lang: 'en' as const };
    expect(accuracyLine({ source: 'none' }, x)).toBe('not tested as a whole');
    expect(methodLine({ approach: 'hedonic', role: 'fallback' }, (a) => a, x)).toBe('Made by: hedonic (statistical fallback)');
  });
});

// ---- Georgian -----------------------------------------------------------------------------------------
describe('Georgian', () => {
  it('every key of the statistical dictionary is in the merged dictionary, with no glued suffix', () => {
    const ka = buildKa();
    for (const [k, v] of Object.entries(KA)) {
      expect(ka[k]).toBe(v);
      expect(v).not.toMatch(/\}-|\)-/);
      for (const banned of ['ფსონ', 'ბიდი', 'ფასის ძრავი', 'ავტომობილ']) expect(v).not.toContain(banned);
    }
  });
  it('the math reads in Georgian when the reader chose Georgian', () => {
    vi.stubGlobal('window', { localStorage: fakeStorage({ 'vp.lang': 'ka' }) });
    const h = html(<LangProvider dict={buildKa()}><ChainSteps m={GOLDEN} /><ModeSwitch mode="statistical" onMode={() => {}} /></LangProvider>);
    expect(h).toContain('მორგება ამ მოდელსა და თაობაზე');
    expect(h).toContain('სტატისტიკური (მხოლოდ ფორმულა)');
    expect(h).toContain('$6,437');
    expect(h).not.toContain('Fit on this model');
  });
});
