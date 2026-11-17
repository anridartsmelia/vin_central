import { createElement } from 'react';
import { confidence, fixed, SOLID_MIN_TESTS } from '../../kit/explain/confidence';
import { pick } from '../../kit/explain/registry';
import type { Confidence, Level, NumberSpec, T, TrailStep } from '../../kit/explain/types';
import { count, date as fmtDate, km as fmtKm, months as fmtMonths, monthsNumber, pct, ratio, usd } from '../../kit/fmt';
import RangeBar from '../../kit/ui/RangeBar';
import { modelName } from './generations';
import { SurvivalFigure, TimeToSellSheetBody } from './sheets';
import type { FormulaAccuracy, PressureData, Resale6mData, TimeToSellData } from './types';

/**
 * The numbers of the Car page in model mode and of time to sell (spec 5.3, 11.3 WP4).
 * FROZEN NAMES (spec 11.4): TIME_TO_SELL, NEVER_SELLS, RESALE_6M. Also BUYING_PRESSURE.
 *
 *   spec            data D            value                              cards
 *   RESALE_6M       Resale6mData      price.forecast.central (6 months)  price_chain
 *   TIME_TO_SELL    TimeToSellData    duration.median_months_to_sell     duration, gauge
 *   NEVER_SELLS     TimeToSellData    duration.p_never_sells             duration
 *   BUYING_PRESSURE PressureData      pressure.pressure_share            pressure
 *
 * The data types are documented in ./types.ts. Each sheet builder is a pure function of the
 * data already on screen; the time-to-sell sheet's body fetches what its data lacks.
 */

/** The price formula's horizon, in months (registry card price_chain: settings.horizon_months). */
export const FORMULA_MONTHS = 6;

/**
 * Buying pressure at or above this share of the normal rate is "high". Mirrors the server's
 * PRESSURE_FLAG (backend/demandlab/constants.py), the level at which the price formula
 * raises its high_pressure flag. Below it the server says "nothing unusual"; there is no
 * "low" threshold on the server, so none is invented here.
 */
export const PRESSURE_HIGH = 2.0;

/** Chain flags that make the 6-month price Rough (advisory flags from the price formula). */
const ROUGH_FLAGS = new Set(['extrapolation_warning', 'high_risk_fresh_generation']);

/** ISO date `n` months after `iso` (calendar months, day kept). */
export function addMonths(iso: string, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1 + Math.round(n), Number(m[3]));
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---- resale in 6 months (the price formula) ------------------------------------------------

function formulaAccuracy(d: Resale6mData): FormulaAccuracy | null {
  const a = d.card?.accuracy as FormulaAccuracy | null | undefined;
  return a ?? null;
}

/** The 6-month price's confidence: the formula's own test, plus this car's advisory flags. */
export function resale6mConfidence(d: Resale6mData): Confidence {
  const a = formulaAccuracy(d);
  const flags = (d.price.chain?.flags.codes ?? []).filter((c) => ROUGH_FLAGS.has(c));
  if (!a || a.tests == null) {
    return confidence({ hasResults: false, rough: flags.map((code) => ({ code })) });
  }
  return confidence({
    tested: a.tests,
    typicalMiss: a.typical_miss_pct != null ? a.typical_miss_pct / 100 : null,
    basis: 'model',
    hasResults: true,
    rough: flags.map((code) => ({ code })),
  });
}

/* i18n:keys */
const CHAIN_LABEL: Record<string, string> = {
  "mileage and year": 'Mileage and year of this car',
  "depreciation": 'Price change over the next 6 months',
  "market pressure": 'Buying pressure',
  "external events": 'Events in force',
};
const CHAIN_NEUTRAL: Record<string, string> = {
  "market pressure": 'no change: a warning only',
  "external events": 'no change to the middle: the range is wider',
};
const FLAG_TEXT: Record<string, string> = {
  external_event_open: 'A new rule or a shock in force applies to this car. Its effect is not in the price yet; the range is widened instead.',
  external_event_announced: 'A new rule has been announced that may apply to this car. Its effect is not in the price yet.',
  high_pressure: 'The company has been buying this model much faster than usual. More of them will reach the market in about five months.',
  pressure_no_baseline: 'There are too few past purchases of this model to say whether buying is unusual.',
  extrapolation_warning: 'This car is outside the mileage or years most of the sales behind the price had, so the price is stretched beyond them.',
  high_risk_fresh_generation: 'This generation is new, so few of its cars have been resold yet.',
  market_shift_alert: 'The market may have changed recently; past sales may not describe it well.',
};
/* i18n:end */

/** "How the price formula built it": one trail line per chain step. */
export function formulaTrail(d: Resale6mData, x: T): TrailStep[] {
  const ch = d.price.chain;
  if (!ch || ch.base == null) return [];
  const bw = ch.base_window;
  const steps: TrailStep[] = [{
    label: 'Cars like this sold for',
    term: 'our_sales',
    value: ch.base,
    fmt: 'usd',
    note: bw.n
      ? x.tp('The middle of {n} sales in the last 6 months, each moved to a typical car ({km}, model year {yr}).',
             { n: count(bw.n), km: fmtKm(bw.mileage ?? 0), yr: Math.round(bw.year ?? 0) })
      : undefined,
  }];
  for (const c of ch.components) {
    const neutral = Math.abs(c.multiplier - 1) < 1e-9;
    steps.push({
      label: CHAIN_LABEL[c.name] ?? c.name,
      value: neutral && CHAIN_NEUTRAL[c.name] ? null : c.effect_pct / 100,
      fmt: 'pct_delta',
      missing: neutral && CHAIN_NEUTRAL[c.name] ? CHAIN_NEUTRAL[c.name] : undefined,
      // Server prose, already in the reader's language (the request carries lang).
      note: c.sentence,
    });
  }
  steps.push({
    label: x.tp('Worth in {n} months', { n: FORMULA_MONTHS }),
    value: d.price.forecast?.central ?? ch.central,
    fmt: 'usd',
    sign: '=',
  });
  return steps;
}

/** This car's own warnings from the price formula, as sentences (never folded). */
export function formulaWarnings(d: Resale6mData, x: T): string[] {
  const ch = d.price.chain;
  if (!ch) return [];
  return ch.flags.codes.map((code) => (FLAG_TEXT[code] ? x.t(FLAG_TEXT[code]) : (ch.flags.messages[code] ?? code)));
}

export const RESALE_6M: NumberSpec<Resale6mData> = {
  id: 'resale_6m',
  term: 'resale_6m',
  cards: () => ['price_chain'],
  level: (d) => resale6mConfidence(d).level,
  tip: (d, x) => x.tp('What a car like this should sell for in {n} months - made by the price formula - {level}', {
    n: FORMULA_MONTHS, level: x.t(levelWord(resale6mConfidence(d).level)),
  }),
  sheet: (d, x) => {
    const f = d.price.forecast;
    const conf = resale6mConfidence(d);
    const a = formulaAccuracy(d);
    const when = addMonths(d.price.asof, FORMULA_MONTHS);
    const howSure: string[] = [];
    if (f) {
      howSure.push(x.tp('Half of cars like this should sell between {lo} and {hi}.', { lo: usd(f.lo), hi: usd(f.hi) }));
      howSure.push(x.t('This is the middle half, not 8 in 10: the price formula publishes only this range.'));
    }
    if (a?.tests != null) {
      const s = d.card?.accuracy?.sentence;
      howSure.push(s ? pick(s, x.lang).text
        : x.tp('Tested on {n} model-and-date checks: typically off by {miss} on the model’s middle sale price.',
               { n: count(a.tests), miss: pct((a.typical_miss_pct ?? 0) / 100) }));
      howSure.push(x.t('The test checks the middle price of a model a few months later, not single cars, so one car can land further away.'));
    } else {
      howSure.push(x.t('The test results could not be loaded.'));
    }
    const co = d.price.coefficients;
    const data: string[] = [];
    if (co) {
      data.push(x.tp('Our sales of this model: the formula is fitted on {n} past sales.', { n: count(co.fitted_on_sales) }));
      data.push(x.tp('Prices for this model move {rate} a year.', {
        rate: (co.depreciation_pct_yr > 0 ? '+' : '') + pct(co.depreciation_pct_yr / 100) }));
    }
    data.push(x.tp('Sales data up to {date}.', { date: fmtDate(d.price.asof, x.lang) }));
    return {
      title: x.tp('Worth in {n} months', { n: FORMULA_MONTHS }),
      value: f?.central ?? null,
      fmt: 'usd',
      missing: 'no forecast for this car',
      date: when,
      confidence: conf,
      what: x.tp('What a car like this ({year}, {km}) should sell for around {date}. Model: {car}.', {
        year: d.year, km: fmtKm(d.km), date: fmtDate(when, x.lang), car: modelName(d.unit),
      }),
      why: x.t('Without a VIN there is no auction date, so this looks a fixed 6 months ahead. With a VIN, the price is taken at the car’s own expected sale date: that is the figure the bid uses.'),
      figure: f ? createElement(RangeBar, {
        lo: f.lo, mid: f.central, hi: f.hi, fmt: 'usd',
        label: x.tp('Half of cars like this: {lo} - {hi}', { lo: usd(f.lo), hi: usd(f.hi) }),
      }) : undefined,
      trail: formulaTrail(d, x),
      howSure,
      methods: [{ id: 'price_chain', role: 'made_by' }],
      data,
      warnings: formulaWarnings(d, x),
      technical: [
        `unit = ${d.unit}`,
        co ? `mileage ${co.mileage_pct_per_10k}%/10k km . year ${co.year_pct}%/yr . depreciation ${co.depreciation_pct_yr}%/yr . residual sd ${co.residual_sd_pct}%` : '',
        f ? `base ${f.base} -> this car ${f.adjusted} -> 6 months ${f.central} [${f.lo}, ${f.hi}] (50%)` : '',
      ].filter(Boolean),
    };
  },
};

// ---- time to sell --------------------------------------------------------------------------

/**
 * Time to sell has no test of its own yet: the registry card `duration` says it "reads out
 * the 'By time on the lot' model, whose test is on that card", and that test is of monthly
 * sales volume, not of how long cars take. So the level is Not tested yet (spec 5.6:
 * "no results"), whatever the curve looks like. WP12: revisit if a duration test lands.
 */
export function timeToSellConfidence(_d: TimeToSellData): Confidence {
  return confidence({ hasResults: false });
}

/**
 * The canonical time to sell: the AVERAGE months among the cars that do sell
 * (Duration.expected_months_given_sale). It is the figure the bid's holding economics read
 * (/api/vinprice max_bid.months_to_sell), so the VIN page and the model page show the same
 * number under the same label. The median ("half sell within") and the never-sell share are
 * in the sheet, with why the average is longer (integrator decision, WP12 hand-off).
 */
export function timeToSellMonths(d: TimeToSellData): number | null {
  return d.duration?.expected_months_given_sale ?? d.months ?? null;
}

export const TIME_TO_SELL: NumberSpec<TimeToSellData> = {
  id: 'time_to_sell',
  term: 'time_to_sell',
  cards: () => ['duration', 'gauge'],
  level: (d) => timeToSellConfidence(d).level,
  tip: (d, x) => {
    const m = timeToSellMonths(d);
    if (m == null) return x.t('How long cars like this take to sell: not available for this model.');
    return x.tp('On average {m} for the cars that sell (about {days} days) - made by the time-to-sell method - {level}', {
      m: fmtMonths(m, x.tp), days: count(m * 30.4375), level: x.t(levelWord(timeToSellConfidence(d).level)),
    });
  },
  sheet: (d, x) => {
    const m = timeToSellMonths(d);
    const du = d.duration;
    const warnings: string[] = [];
    if (du && du.n_at_risk < SOLID_MIN_TESTS) {
      warnings.push(x.tp('Only {n} listings of this model stand behind this curve, so it is rough and flat.', { n: count(du.n_at_risk) }));
    }
    const what = du && m != null && du.median_months_to_sell != null
      ? x.tp('On average {m} once it is on the lot, counting only the cars that do sell. Half of all cars like this sell within {med}; {never} in 100 never sell.', {
          m: fmtMonths(m, x.tp), med: fmtMonths(du.median_months_to_sell, x.tp), never: Math.round(du.p_never_sells * 100) })
      : m != null ? x.tp('Cars like this take {m} to sell.', { m: fmtMonths(m, x.tp) })
        : x.t('We cannot say how long cars like this take to sell.');
    return {
      title: x.t('Time to sell'),
      value: m,
      fmt: 'months',
      missing: 'not available',
      confidence: timeToSellConfidence(d),
      what,
      why: x.t('Counted from the day the car is put up for sale in Rustavi, not from the auction.'),
      figure: createElement(TimeToSellSheetBody, { ...d, months: d.months ?? null }),
      howSure: [
        ...(du ? [x.tp('Based on {n} listings of this model.', { n: count(du.n_at_risk) })] : []),
        ...(du?.median_months_to_sell != null
          ? [x.t('The average is longer than the half-way point because a few cars take many months to sell and pull the average up.')]
          : []),
        x.t('Cars still for sale count as “not sold yet”, not as failures.'),
      ],
      methods: [
        { id: 'duration', role: 'made_by' },
        { id: 'gauge', role: 'other' },
        { id: 'pricetime', role: 'other' },
      ],
      data: [x.t('Company listings in Rustavi over the last 24 months: each car from the day it was listed to the day it sold or was taken down.')],
      warnings,
      technical: du ? [
        `scope = ${du.scope} . as of ${du.asof} . n_at_risk ${du.n_at_risk}`,
        `median ${du.median_months_to_sell} . mean given sale ${du.expected_months_given_sale} . p_never ${du.p_never_sells} (not sold within ${du.p_sold_by.length} months)`,
      ] : [],
    };
  },
};

export const NEVER_SELLS: NumberSpec<TimeToSellData> = {
  id: 'never_sells',
  term: 'never_sells',
  cards: () => ['duration'],
  level: (d) => timeToSellConfidence(d).level,
  tip: (d, x) => (d.duration
    ? x.tp('{n} in 100 cars like this are not sold within {m} months - made by the time-to-sell method', {
        n: Math.round(d.duration.p_never_sells * 100), m: d.duration.p_sold_by.length })
    : x.t('How many cars like this never sell: not available for this model.')),
  sheet: (d, x) => {
    const du = d.duration;
    return {
      title: x.t('Never sell'),
      value: du ? du.p_never_sells : null,
      fmt: 'chance',
      missing: 'not available',
      confidence: timeToSellConfidence(d),
      what: du
        ? x.tp('Out of 100 cars like this put up for sale today, about {n} are not sold within {m} months: they are taken down or still waiting.', {
            n: Math.round(du.p_never_sells * 100), m: du.p_sold_by.length })
        : x.t('We cannot say how many cars like this never sell.'),
      why: x.t('A typical time to sell hides these cars completely, so they are counted on their own.'),
      figure: du ? createElement(SurvivalFigure, { d: du }) : undefined,
      methods: [{ id: 'duration', role: 'made_by' }],
      data: [x.t('Company listings in Rustavi over the last 24 months: each car from the day it was listed to the day it sold or was taken down.')],
      warnings: [],
    };
  },
};

// ---- buying pressure -----------------------------------------------------------------------

/* i18n:keys */
const PRESSURE_WORD = { high: 'high', usual: 'nothing unusual', none: 'no baseline' };
/* i18n:end */

/** The word for a pressure share (English key; translate with t()). */
export function pressureWord(share: number | null | undefined): string {
  if (share == null) return PRESSURE_WORD.none;
  return share >= PRESSURE_HIGH ? PRESSURE_WORD.high : PRESSURE_WORD.usual;
}

export const BUYING_PRESSURE: NumberSpec<PressureData> = {
  id: 'buying_pressure',
  term: 'buying_pressure',
  cards: () => ['pressure'],
  level: () => 'untested',
  tip: (d, x) => (d.pressure.pressure_share == null
    ? x.t('There are too few past purchases of this model to say whether buying is unusual.')
    : x.tp('The company is buying this model at {r} its normal rate. {high} or more counts as high.', {
        r: ratio(d.pressure.pressure_share), high: ratio(PRESSURE_HIGH) })),
  sheet: (d, x) => {
    const p = d.pressure;
    return {
      title: x.t('Buying pressure'),
      value: p.pressure_share,
      fmt: 'ratio',
      missing: 'no baseline',
      date: p.asof,
      // A count, measured; what it means for the price has not been validated yet.
      confidence: fixed('untested', ['no_results']),
      what: x.tp('The company bought {n} of this model in the last 6 months. A normal 6 months would be about {norm}.', {
        n: count(p.buy_6m), norm: count(p.buy_norm) }),
      why: x.t('Cars bought now reach the market about five months later, so this is the earliest warning of a glut.'),
      howSure: [
        x.tp('{high} or more of the normal rate counts as high. Below that it is nothing unusual.', { high: ratio(PRESSURE_HIGH) }),
        x.t('It does not change the price: there are too few past gluts to measure by how much one moves it.'),
      ],
      methods: [{ id: 'pressure', role: 'made_by' }],
      data: [x.t('The company’s own auction purchases bound for Georgia.')],
      warnings: [],
      technical: [`pressure_share ${p.pressure_share} . buy_6m ${p.buy_6m} . buy_norm ${p.buy_norm} (${p.buy_norm_count} in 12 months) . inflow_ratio ${p.inflow_ratio}`],
    };
  },
};

// ---- helpers -------------------------------------------------------------------------------

/* i18n:keys */
const LEVEL_KEY: Record<Level, string> = {
  solid: 'Solid', rough: 'Rough', guess: 'Guess', untested: 'Not tested yet',
};
/* i18n:end */
function levelWord(l: Level): string { return LEVEL_KEY[l]; }

/** "1.8 months" for a row value (one decimal, the unit word translated). */
export function monthsShort(m: number, x: T): string {
  return x.tp('{n} months', { n: monthsNumber(m) });
}
