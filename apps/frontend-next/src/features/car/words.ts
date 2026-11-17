import { date as fmtDate, usd } from '../../kit/fmt';
import type { T } from '../../kit/i18n';
import type { BuyView, Reason, Words2 } from './buyView';

/**
 * The Car answer's sentences, composed on the client from codes (spec 8.6), so a reader in
 * Georgian never gets server English where a code exists. Every template is English, a
 * dictionary key in i18n/ka/car.ts. Placeholders by name: {v} {a} {m} {r} are dollars,
 * {date} a date; anything else is put in as given.
 */
/* i18n:keys */
export const REASON_TEMPLATE: Record<string, string> = {
  'v.resale_at_sale': 'It should resell for about {v} when it sells, around {date}.',
  'v.repair_comes_off': 'Every $1 of repair comes off this. Repairs over {r} make it a loss.',
  'v.repair_comes_off_plain': 'Every $1 of repair comes off this.',
  'v.before_repairs': 'Before repairs the most you could bid is {v}.',
  'v.no_repair': 'We never guess repairs: the bid comes off your estimate dollar for dollar.',
  'v.repair_too_high': 'Before repairs the most you could bid is {v}, and your repair estimate is {r}.',
  'v.costs_exceed': 'Even before repairs the costs exceed the resale price.',
  'v.no_resale': 'The resale price could not be worked out for this car, so there is no bid.',
  'v.rough': 'This is rough: it rests on {why}.',
  'v.optimistic': 'The cost of money while it sells is not estimated, so the bid is optimistic.',
  'v.bid_above': 'Bidding is already at {a}, above this limit.',
  'v.bid_below': 'Bidding is at {a} so far, below this limit.',
  'v.sold_above': 'It sold at {a}, above this limit.',
  'v.sold_below': 'It sold at {a}, below this limit.',
  'v.landed_placeholder': 'The cost of getting it here is a placeholder (22% of resale), not past shipments.',
  'rough.unit_unknown': 'a model the price formula does not know',
  'rough.no_sales': 'a model the company has never sold',
  'rough.no_mileage': 'an unknown mileage',
  'rough.landed_placeholder': 'a landed cost assumed at 22% of resale, with no record for this model',
  'note.fuel_inferred': 'No source gives this car’s fuel, so we took it as {value}.',
  'note.odometer_placeholder': 'The odometer shows a blank, not a reading, so the car is priced with its mileage unknown.',
};
/* i18n:end */

const MONEY = new Set(['v', 'a', 'm', 'r']);

/** Fill a template's placeholders: dollars and dates formatted for the reader. */
export function fillVars(vars: Record<string, string | number> | undefined, x: T): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, val] of Object.entries(vars ?? {})) {
    if (MONEY.has(k) && typeof val === 'number') out[k] = usd(val);
    else if (k === 'date' && typeof val === 'string') out[k] = fmtDate(val, x.lang);
    else if (k === 'value' && typeof val === 'string') out[k] = x.t(val);
    else out[k] = val;
  }
  return out;
}

/** Is this server prose shown in English to a Georgian reader? */
export function englishInKa(r: Reason, x: T): boolean {
  return x.lang === 'ka' && !REASON_TEMPLATE[r.code] && r.textLang !== 'ka' && !!r.text
    && x.t(r.text) === r.text;
}

/** One reason in the reader's language. `view` supplies the rough list for 'v.rough'. */
export function reasonText(r: Reason, x: T, view?: BuyView): string {
  const tpl = REASON_TEMPLATE[r.code];
  if (!tpl) return r.text ? x.t(r.text) : r.code;
  const vars = fillVars(r.vars, x);
  if (r.code === 'v.rough' && view) vars.why = roughWhy(view, x);
  return x.tp(tpl, vars);
}

/** "a model the company has never sold; an unknown mileage". */
export function roughWhy(view: BuyView, x: T): string {
  return view.deal.rough.map((r) => reasonText(r, x)).join('; ');
}

/** {en, ka} in the reader's language. A pair whose ka repeats the en goes through t(). */
export function bi(w: Words2, x: T): string {
  if (x.lang !== 'ka') return w.en;
  return w.ka && w.ka !== w.en ? w.ka : x.t(w.en);
}

/** The price formula's statuses (Logic 8), in words. Server text, translated where ka.ts has it. */
export function statusText(s: { code: string; text: string }, x: T): string {
  return x.t(s.text);
}

/**
 * Strings that reach t() through a `missing:` / `note:` / default-parameter, where the
 * checker cannot see them. Listed here so i18n:check counts them; not used at runtime.
 */
/* i18n:keys */
export const PASSED_KEYS = [
  'not known yet', 'not entered - no bid without it', 'not estimated - the bid is optimistic',
  'not estimated: no holding time is known', 'not entered: this is before repairs',
  'no bid until a repair estimate is entered', 'no bid', 'not given - this deal is rough',
  'not given - the auction price is not tested yet', 'not reliable yet',
  'forecasts of cars that already sold', 'listings it had not seen',
];
/* i18n:end */
