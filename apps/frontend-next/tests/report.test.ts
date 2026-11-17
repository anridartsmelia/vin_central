import { describe, expect, it } from 'vitest';
import { GROUPS, MODULES, MODULE_STATUS_LABEL, REASON_LABEL, REPORT_STATUS_LABEL, VERDICT_LABEL } from '../src/features/report/catalog';
import { KA } from '../src/features/report/i18n/report.ka';
import { buildKa } from '../src/i18n';
import * as mock from '../src/features/report/mock';
import { matchPattern } from '../src/shell/registry';
import routes from '../src/features/report/routes';

/** features/report against docs/contracts/vin-report.md (sections 1.1, 3.2, 7). No server, no spend. */
const NORMATIVE = ['facts.vehicle', 'facts.history', 'facts.nhtsa', 'collect.apiauctions', 'collect.carfax',
  'collect.autohelperbot', 'price.verdict', 'price.bid_limit', 'price.resale', 'price.new', 'price.auction',
  'price.time_to_sell', 'price.profit', 'price.methods', 'market.forward', 'market.trend', 'market.signals',
  'market.listings', 'dealers.buyers', 'dealers.lots', 'ai.guarantee'];

describe('VIN report catalog', () => {
  it('has exactly the normative module ids, in order', () => {
    expect(MODULES.map((m) => m.id)).toEqual(NORMATIVE);
  });
  it('defaults match section 1.1 (all on but AutoHelperBot and method comparison)', () => {
    expect(MODULES.filter((m) => !m.defaultOn).map((m) => m.id)).toEqual(['collect.autohelperbot', 'price.methods']);
    expect(MODULES.filter((m) => m.paid).map((m) => m.refresh)).toEqual(['apiauctions', 'carfax', 'ai_guarantee']);
  });
  it('every reader-facing word has Georgian', () => {
    const ka = buildKa();
    const words = [
      ...MODULES.map((m) => m.label), ...GROUPS.flatMap((g) => [g.label, g.hint]),
      ...Object.values(MODULE_STATUS_LABEL), ...Object.values(REPORT_STATUS_LABEL),
      ...Object.values(REASON_LABEL), ...Object.values(VERDICT_LABEL), 'Full report',
    ];
    expect(words.filter((w) => !ka[w])).toEqual([]);
    expect(Object.keys(KA).length).toBeGreaterThan(200);
  });
  it('one pattern serves the form, the list and a report', () => {
    const p = routes[0].pattern;
    expect(matchPattern(p, ['report'])).toEqual({});
    expect(matchPattern(p, ['report', 'list'])).toEqual({ id: 'list' });
    expect(matchPattern(p, ['report', 'abc'])).toEqual({ id: 'abc' });
  });
});

describe('VIN report mock (the typed stand-in for section 3)', () => {
  it('estimates nothing when no refresh is ticked, and the refreshed cost when one is', async () => {
    const base = { vin: '4T1BF1FK2EU336816', modules: NORMATIVE as never, repair_usd: 1500, confirm_spend: false, lang: 'en' as const,
                   refresh: { apiauctions: false, carfax: false, ai_guarantee: false } };
    expect((await mock.estimate(base)).estimate_cents).toBe(0);
    expect((await mock.estimate({ ...base, confirm_spend: true, refresh: { carfax: true } })).estimate_cents).toBe(100);
  });
  it('a created report starts queued and its unknown modules never appear', async () => {
    const a = await mock.create({ vin: '4T1BF1FK2EU336816', modules: ['price.resale'], refresh: {}, confirm_spend: false, lang: 'en' });
    expect(a.status).toBe('queued');
    const r = await mock.get(a.id);
    expect(Object.keys(r.modules).sort()).toEqual(['facts.vehicle', 'price.resale']);
  });
});
