import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ReportDocument from '../src/features/report/ReportDocument';
import ExecSummary from '../src/features/report/ExecSummary';
import StatPrice, { statPart, statSummary } from '../src/features/report/StatPrice';
import type { ModuleId, ModuleState, Report } from '../src/features/report/types';
import { LangProvider } from '../src/kit/i18n';
import { buildKa } from '../src/i18n';

/**
 * Statistical mode in the full report: the price section and the summary's price figures come from the
 * statistical part each price module stores beside its default figure (backend statTarget ... statVerdict).
 * Never the default figures, and a report made before the parts were stored says so. No DOM: text render.
 */
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
afterEach(() => vi.unstubAllGlobals());
// the sources table asks who is reading (an admin sees more): a signed-in expert, no provider needed
vi.mock('../src/auth', () => ({ useAuth: () => ({ atLeast: () => false, user: { id: 7, role: 'expert' } }), HOME_AFTER_SIGN_OUT: '#/home' }));

const done = (validation: string | null = 'validated'): ModuleState => ({ status: 'done', data_date: '2026-10-20', validation });
const PRICE: ModuleId[] = ['price.verdict', 'price.bid_limit', 'price.resale', 'price.new', 'price.auction', 'price.time_to_sell', 'price.profit'];
const method = (approach: string) => ({ approach, family: 'statistical' });

function report(withStat = true): Report {
  const st = <T,>(v: T) => (withStat ? { statistical: v } : {});
  return {
    id: '00000000-0000-4000-8000-000000000001', vin: '4T1BF1FK2EU336816', status: 'done', created_at: '2026-10-20T10:00:00Z',
    created_by: 'expert@test.invalid', as_of: '2026-10-20', params: { repair_usd: null, lang: 'en' }, spend_cents: 0,
    modules: Object.fromEntries(PRICE.map((m) => [m, done()])),
    results: {
      'price.verdict': { verdict: { call: 'bid', headline_code: 'bid_up_to', max_bid: 2128, reason_codes: [], risks: [] },
                         ...st({ ok: true, verdict: { call: 'bid', headline_code: 'bid_up_to', max_bid: 2550, reason_codes: [], risks: [] } }) },
      'price.bid_limit': { usable: true, max_bid: 2128, before_repair: 2128, repair_usd: null, components: {},
                           ...st({ ok: true, usable: true, max_bid: 2550, before_repair: 2550, repair_usd: null, basis: 'before_repairs',
                                   components: { resale: 6010, landed_cost: 1746, margin: 721, risk_buffer: 493 }, method: method('maxbid'),
                                   math: { lines: [{ line: 'max_bid', sign: '=', value: 2550 }], formula: ['max_bid = resale - costs'], resale_low: 5517,
                                           before_repair: 2550, margin_pct: 0.12, risk_factor: 1, usable: true } }) },
      'price.resale': { p50: 6410, p10: 5600, p90: 7200, expected_sale_date: '2027-02-01',
                        ...st({ ok: true, p50: 6010, p10: 5100, p90: 6900, expected_sale_date: '2027-01-13', family: 'statistical',
                                method: method('engine'), math: null, statuses: [] }) },
      'price.new': { p50: 24000, ...st({ ok: false, reason: 'No statistical new figure for this car.' }) },
      'price.auction': { p50: 2300, ...st({ ok: true, p50: 1250, family: 'statistical', method: method('hedonic_noretail'),
                                            math: { kind: 'summary', approach: 'hedonic_noretail', formula: ['log(p) = a + b x'], inputs: {}, median: 1250 } }) },
      'price.time_to_sell': { months: 2.4, duration: null, ...st({ ok: true, months: 2.7, method: { approach: 'duration', family: 'statistical' }, math: null }) },
      'price.profit': { deal: { expected_profit: 900 }, ...st({ ok: true, deal: { expected_profit: 1267, p_profit: 0.82 }, method: method('deal'), math: null }) },
    },
    summary: { verdict: { code: 'bid', label_key: 'bid_up_to' }, bid_limit: { usd: 2128, usable: true, before_repair: 2128 },
               resale: { p50: 6410, expected_sale_date: '2027-02-01' }, time_to_sell: { months: 2.4 }, top_dealers: [] },
  };
}

describe('the full report in statistical mode', () => {
  it('shows the stored statistical figures, never the default ones, and says when a part has none', () => {
    const h = html(<StatPrice rep={report()} />);
    for (const v of ['$6,010', '$5,100', '$6,900', '$1,250', '$2,550', '$1,267', 'about 2.7 months']) expect(h).toContain(v);
    for (const v of ['$6,410', '$2,300', '$24,000', '$2,128', '2.4 months']) expect(h).not.toContain(v);
    expect(h).toContain('No statistical figure for this part.');
    expect(h).toContain('No statistical new figure for this car.');
    expect(h).toContain('max_bid = resale - costs');
    expect(h).toContain('Show the math');
  });

  it('a report made before the parts were stored asks to be run again instead of showing default figures', () => {
    const rep = report(false);
    expect(statPart(rep, 'price.resale')).toBeUndefined();
    const h = html(<StatPrice rep={rep} />);
    expect(h).toContain('This report was made before statistical figures were kept with it. Run it again to see them.');
    expect(h).not.toContain('$6,410');
  });

  it('the summary takes its price figures from the statistical parts', () => {
    const s = statSummary(report())!;
    expect(s.bid_limit?.usd).toBe(2550);
    expect(s.resale?.p50).toBe(6010);
    expect(s.time_to_sell?.months).toBe(2.7);
    expect(s.verdict?.label_key).toBe('bid_up_to');
    const h = html(<ExecSummary rep={report()} statistical />);
    expect(h).toContain('$6,010');
    expect(h).not.toContain('$6,410');
    expect(h).toContain('Statistical mode: the price figures in this summary come from statistical methods only.');
    expect(statSummary(report(false))?.resale).toBeNull();
  });

  it('the report document switches the whole price section with the mode', () => {
    const stat = html(<ReportDocument rep={report()} embedded statistical />);
    const blend = html(<ReportDocument rep={report()} embedded />);
    expect(stat).toContain('$6,010');
    expect(stat).not.toContain('$6,410');
    expect(blend).toContain('$6,410');
    expect(blend).not.toContain('$6,010');
  });

  it('reads in Georgian', () => {
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => (k === 'vp.lang' ? 'ka' : null), setItem: () => {}, removeItem: () => {} } });
    const h = html(<LangProvider dict={buildKa()}><StatPrice rep={report()} /></LangProvider>);
    expect(h).toContain('ამ ნაწილისთვის სტატისტიკური ციფრი არ არის.');
    expect(h).toContain('ამ მანქანისთვის ახალი მანქანის სტატისტიკური ფასი არ არის.');
    expect(h).not.toContain('No statistical figure for this part.');
  });
});
