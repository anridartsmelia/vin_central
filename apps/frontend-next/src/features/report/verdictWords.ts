import { date as fmtDate, usd } from '../../kit/fmt';
import type { T } from '../../kit/i18n';
import { REASON_TEMPLATE } from '../car/words';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The price engine's verdict reasons and risks in the reader's language. The engine writes every
 * sentence in English and sends its code and values with it ("Georgian is the client's job",
 * models server/vin/verdict.py and bid.py), so the report composes the sentence from the code here,
 * the same way the Car page's verdict hero does (features/car/words.ts). An unknown code falls back
 * to the English sentence through t(), marked as English for a Georgian reader.
 */
/* i18n:keys */
const TEMPLATE: Record<string, string> = {
  resale: 'A car like this resells for about {v} in Rustavi, around {date}.',
  resale_nodate: 'A car like this resells for about {v} in Rustavi.',
  months_to_sell: 'Expect about {m} months to sell it once it is listed.',
  before_repair: 'Before repairs, the most to pay is {v}; every dollar of repair comes off that.',
  segment_rising: 'Sales of cars of this type ({segment}) are up {pct}% over six months.',
  segment_falling: 'Sales of cars of this type ({segment}) are down {pct}% over six months, so expect a longer wait than the time to sell says.',
  damage_severe: 'Damage is recorded as {damage}, which often makes a car not worth repairing for resale.',
  damage: 'Damage recorded: {damage}.',
  title_branded: 'The title is “{title}”. A branded title limits how the car can be registered and resold, and the resale price is worked out from ordinary sales.',
  high_mileage: '{km} km is high: well beyond the mileage of most of the sales this price is worked out from.',
  rule_change: 'A rule change is in force for this kind of car. The range is wider; the middle is not moved, because we know the direction but not the size.',
  thin_whole_few: 'Priced on the whole model {unit}, all years together, from only {n} company sales: fewer than the {low} needed to price a model on its own. Treat its prices as rough.',
  thin_whole: 'Priced on the whole model {unit}, all years together ({n} company sales), so cars of other generations set this price too.',
  thin_few: 'Only {n} company sales of {unit}, fewer than the {low} needed to price a model on its own. Treat its prices as rough.',
  rough: 'Treat the numbers as rough: {why}.',
  outside_coverage: 'This car is outside what the price engine covers, so the prices come from our backup models.',
  bid_stale: 'The last bid we saw, {amount}, is too old to use. Check the live bid before you bid.',
  bid_age_unknown: 'A bid of {amount} is recorded for this car, but we do not know when it was seen, so it is not used. Check the live bid before you bid.',
  lot_past: 'The auction for this lot was on {date} and has ended. Do not plan a bid on this lot.',
};
/* i18n:end */

const MONEY = new Set(['v', 'amount', 'max', 'current', 'room']);

function vars(raw: Record<string, any> | undefined, x: T): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, val] of Object.entries(raw ?? {})) {
    if (val == null) continue;
    if (MONEY.has(k) && typeof val === 'number') out[k] = usd(val);
    else if ((k === 'date' || k === 'auction_at') && typeof val === 'string') out[k] = fmtDate(val.slice(0, 10), x.lang);
    else if (k === 'km' && typeof val === 'number') out[k] = Math.round(val).toLocaleString('en-US');
    else if (k === 'damage' && typeof val === 'string') out[k] = x.t(val.charAt(0) + val.slice(1).toLowerCase());
    else out[k] = typeof val === 'number' || typeof val === 'string' ? val : String(val);
  }
  return out;
}

/** One verdict reason or risk as { text, english }: english is true when a Georgian reader still gets the engine's English. */
export function verdictLine(item: any, x: T): { text: string; english: boolean } {
  if (typeof item === 'string') {
    const s = x.t(item);
    return { text: s, english: x.lang === 'ka' && s === item };
  }
  const code = String(item?.code ?? '');
  const raw: Record<string, any> = { ...(item?.vars ?? {}) };
  let key = code;
  if (code === 'resale' && !raw.date) key = 'resale_nodate';
  if (code === 'lot_past') raw.date = raw.auction_at;
  if (code === 'rough') {
    const tpl = REASON_TEMPLATE[`rough.${String(raw.rough ?? '')}`];
    raw.why = tpl ? x.t(tpl) : x.t(String(raw.text ?? ''));
    delete raw.text;
  }
  const tpl = TEMPLATE[key];
  if (tpl && (code !== 'lot_past' || raw.date)) {
    const v = vars(raw, x);
    if (code === 'rough') v.why = raw.why;
    return { text: x.tp(tpl, v), english: false };
  }
  const en = String(item?.text ?? item?.code ?? '');
  const s = x.t(en);
  return { text: s, english: x.lang === 'ka' && s === en };
}
