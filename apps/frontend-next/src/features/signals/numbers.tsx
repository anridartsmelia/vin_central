import type { EmergingScan, EmergingSignal, Regime, Series } from '../../api/client';
import { LEVEL_WORD, confidence } from '../../kit/explain/confidence';
import type { Confidence, NumberSpec, T, TrailStep } from '../../kit/explain/types';
import { count, date as fmtDate, month as fmtMonth, parseDay, pct, ratio } from '../../kit/fmt';
import { modelName as carName } from '../carmodel/generations';
import { RatioFigure, RegimeFigure } from './figures';
import { KIND, LUCK_WORD, STATE_WORD, luckWord, oneDecimal, unfinishedMonth } from './words';

/**
 * Number specs for Signals (WP6; spec 5.3 "emerging_ratio" and "regime").
 *
 *   emerging_ratio   one model's selling speed against cars of its price
 *                    trail: sold vs expected -> months watched -> could be luck
 *   regime           has the market changed? (the two break detectors)
 *                    trail: detector -> alert / confirmed -> track record
 *
 * Both sheets are built on the client from the payloads already on the page
 * (/api/emerging and /api/regime), so they need no endpoint of their own.
 *
 * REGIME is registered by SignalsPage, so `#/signals?sheet=number:regime` (the Market page's
 * regime chip, WP5) reopens it. EMERGING_RATIO is opened per row with that row's data
 * (openNumber), so it is not registered: a reload of its sheet says the number is gone.
 */

// ---- emerging_ratio ------------------------------------------------------------------------

export interface RatioData {
  s: EmergingSignal;
  scan: EmergingScan;
  /** The q-value after allowing for how many models were checked (BH), whatever the setting. */
  q: number | null;
}

/**
 * Fewest sales behind a lead before it stops counting as thin. 5 is the strict setting's own
 * floor (min_sold): below it a ratio rests on a handful of cars.
 */
export const THIN_SOLD = 5;

/** Whether the idea behind the list (selling fast now -> selling more later) was shown. */
export function premiseShown(scan: EmergingScan): boolean {
  return scan.track_record.premise_p < 0.05;
}

/**
 * The confidence of a lead. Not tested yet while the flags cannot be scored
 * (flag_precision null: judging a flag needs nine months of what happened next), with
 * "few sales" added when the lead rests on fewer than THIN_SOLD sales. Once flags are scored,
 * a premise not shown in the data still holds it at Rough.
 */
export function ratioConfidence(d: RatioData): Confidence {
  const r = d.scan.track_record;
  const scored = r.flag_precision != null;
  return confidence({
    tested: scored ? r.flags : 0,
    hasResults: scored,
    signalTier: d.s.observed < THIN_SOLD ? 'thin' : null,
    rough: scored && !premiseShown(d.scan) ? [{ code: 'premise_not_shown' }] : null,
  });
}

function ratioTrail(s: EmergingSignal, x: T): TrailStep[] {
  return [
    { label: 'Sold in the months tested', value: s.observed, fmt: 'count' },
    { label: 'Expected for cars at this price', value: s.expected, fmt: 'plain',
      note: x.t('what the comparison cars would have sold in the same time on sale') },
    { label: 'Times as fast as its price group', value: s.ratio, fmt: 'ratio', sign: '=',
      missing: x.t('not enough sales to measure') },
    { label: 'Months of cars on sale we watched', term: 'car_months', value: s.exposure_months,
      fmt: 'count', note: x.t('the more there are, the more the figure can be trusted') },
    { label: 'Comparison cars', value: s.ref_exposure, fmt: 'count',
      note: x.t('what the expected figure was worked out from; more is better') },
  ];
}

export const EMERGING_RATIO: NumberSpec<RatioData> = {
  id: 'emerging_ratio',
  term: 'chance_luck',
  cards: () => ['emerging'],
  level: (d) => ratioConfidence(d).level,
  tip: (d, x) => x.tp('How much faster than cars of its price it sold - made by the trend detector - {level}',
                      { level: x.t(LEVEL_WORD[ratioConfidence(d).level]) }),
  sheet: (d, x) => {
    const { s, scan } = d;
    const r = scan.track_record;
    const car = carName(s.unit);
    const conf = ratioConfidence(d);
    const luck = x.t(LUCK_WORD[luckWord(d.q)]);
    const howSure: string[] = [];
    if (s.ci_low != null && s.ci_high != null) {
      howSure.push(x.tp('The evidence fits anything from {lo} to {hi} as fast. A range that reaches down to 1.0x means this could be nothing.',
                        { lo: ratio(s.ci_low), hi: ratio(s.ci_high) }));
    }
    howSure.push(x.tp('Could be luck: {word}. That allows for how many models were checked: {n}.',
                      { word: luck, n: count(scan.tested) }));
    howSure.push(x.tp('Over the last {m} months this check ran {tests} times and raised {flags} flags, where chance alone would have raised about {chance}. None of those flags can be scored yet: judging one needs nine months of what happened next.',
                      { m: count(r.months), tests: count(r.tests), flags: count(r.flags),
                        chance: count(r.expected_from_chance) }));
    howSure.push(premiseShown(scan)
      ? x.tp('The idea behind the list held on past data: the fastest-selling third of models went on to grow {a}, the slowest third {b}, across {n} model-months.',
             { a: ratio(r.growth_fastest_third), b: ratio(r.growth_slowest_third), n: count(r.premise_n) })
      : x.tp('The idea behind the list, that selling fast now comes before selling more later, is not visible in our data yet: the fastest-selling third of models went on to grow {a}, the slowest third {b}, across {n} model-months. A gap that small could be luck.',
             { a: ratio(r.growth_fastest_third), b: ratio(r.growth_slowest_third), n: count(r.premise_n) }));

    const data: string[] = [
      x.tp('Our lot in Rustavi, to {date}: {sold} sold of {listed} listed in the months tested; {allSold} sold of {allListed} over its whole history.',
           { date: fmtDate(scan.asof, x.lang), sold: count(s.n_sold_window), listed: count(s.n_listings_window),
             allSold: count(s.n_sold), allListed: count(s.n_listings) }),
      x.tp('Still on the lot: {open}. Bought at auction in the last six months, not here yet: {pipe}. Different sellers behind the sales: {sellers}.',
           { open: count(s.n_open), pipe: count(s.pipeline_n), sellers: count(s.sellers) }),
    ];
    if (s.discount != null && s.ref_discount != null) {
      data.push(x.tp('Sold {d} below the asking price, against {rd} for cars of its price.',
                     { d: pct(s.discount), rd: pct(s.ref_discount) }));
    }

    const warnings: string[] = [];
    if (!premiseShown(scan)) warnings.push(x.t('Leads, not facts: the idea behind this list is not shown in our data yet.'));
    if (s.ci_low != null && s.ci_low <= 1) warnings.push(x.t('Its range reaches down to normal speed: this could be nothing.'));
    if (!s.mapped) warnings.push(x.t('Our model list does not break this car into generations, so we cannot tell an old one from a new one by name alone.'));
    if (s.observed < THIN_SOLD) warnings.push(x.tp('It rests on {n} sales.', { n: count(s.observed) }));
    // Server prose, already in the reader's language (the scan takes ?lang=).
    warnings.push(...s.caveats);

    return {
      title: x.tp('Selling speed: {car}', { car }),
      value: s.ratio,
      fmt: 'ratio',
      missing: 'not enough sales to measure',
      date: scan.asof,
      confidence: conf,
      what: x.tp('{car}: {o} sold where {e} were expected for cars at this price over the same months.',
                 { car, o: count(s.observed), e: oneDecimal(s.expected) }),
      why: x.tp('Compared against {cls}.', { cls: s.ref_class }),
      figure: <RatioFigure d={d} />,
      trail: ratioTrail(s, x),
      howSure,
      methods: [{ id: 'emerging', role: 'made_by' }],
      data,
      warnings,
      technical: [
        `unit: ${s.unit} . kind: ${s.kind} (${KIND[s.kind]?.label ?? s.kind}; from ${s.inferred_from}) . mapped: ${s.mapped}`,
        `segment: ${s.segment ?? '-'} . price band: ${s.band ?? '-'} . stage: ${s.stage}`,
        `O = ${s.observed} . E = ${s.expected} . O/E = ${s.ratio ?? '-'} . 95% interval ${s.ci_low ?? '-'} to ${s.ci_high ?? '-'}`,
        `exact Poisson tail p = ${s.p_speed ?? '-'} . BH q (all ${scan.tested} checked) = ${d.q ?? '-'} . scan q_speed = ${s.q_speed ?? '-'}`,
        `setting: ${scan.setting} (q ${scan.q}, correction ${scan.correction}) . expected false flags ${scan.expected_false}`,
        `price test: discount ${s.discount ?? '-'} vs class ${s.ref_discount ?? '-'} . p_price ${s.p_price ?? '-'} . cheap ${s.cheap ?? '-'}`,
        `pipeline: ${s.pipeline_n} (x${s.pipeline_ratio ?? '-'}) . growth x${s.growth ?? '-'} . top seller share ${s.top_seller_share ?? '-'}`,
        `track record measured ${r.measured_on} on snapshot ${r.snapshot}: Spearman ${r.premise_spearman}, p ${r.premise_p}`,
      ],
    };
  },
};

// ---- regime --------------------------------------------------------------------------------

export interface RegimeData {
  r: Regime;
  /** The data date (/api/meta asof): the latest month is unfinished when it contains it. */
  asof: string | null;
}

export type DetectorState = 'quiet' | 'alert' | 'confirmed';

/** Months of warm-up before a detector's state counts (backend regime.DETECT_MIN_MONTHS). */
const WARMUP_MONTHS = 12;
/** The window after a known break in which firing counts as catching it (regime.verify). */
const BREAK_WINDOW_MONTHS = 8;
/** A cohort of auction buys is fully readable on the lot only about this many months later. */
export const FUNNEL_DELAY_MONTHS = 10;

export interface SeriesNow {
  state: DetectorState;
  month: string;
  value: number | null;
  firedMonths: string[];
  lastFired: string | null;
}

export function seriesNow(s: Series): SeriesNow | null {
  const n = s.month.length;
  if (!n) return null;
  const fired = s.month.filter((_, i) => s.state[i] && s.state[i] !== 'quiet');
  const st = s.state[n - 1];
  return {
    state: st === 'alert' || st === 'confirmed' ? st : 'quiet',
    month: s.month[n - 1],
    value: s.value[n - 1] ?? null,
    firedMonths: fired,
    lastFired: fired.length ? fired[fired.length - 1] : null,
  };
}

function addMonths(d: Date, k: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + k, d.getDate());
}

/**
 * How the detector did on the break we already know about: the same arithmetic as the
 * backend's regime.verify (golden/regime_assertions.json), so the sheet cannot disagree with it.
 */
export function breakRecord(s: Series, breakAt: string): { caught: boolean; lag: number | null; falsePct: number | null } {
  const brk = parseDay(breakAt);
  if (!brk) return { caught: false, lag: null, falsePct: null };
  const end = addMonths(brk, BREAK_WINDOW_MONTHS);
  let caught = false;
  let lag: number | null = null;
  let usable = 0;
  let falseFires = 0;
  s.month.forEach((m, i) => {
    const d = parseDay(m);
    if (!d) return;
    const fired = !!s.state[i] && s.state[i] !== 'quiet';
    const inwin = d >= brk && d <= end;
    if (fired && inwin) caught = true;
    if (fired && d >= brk && lag === null) lag = Math.round((d.getTime() - brk.getTime()) / 86_400_000 / 30.44);
    if (i >= WARMUP_MONTHS) {
      usable++;
      if (fired && !inwin) falseFires++;
    }
  });
  return { caught, lag, falsePct: usable ? falseFires / usable : null };
}

/** The whole market's state: the stronger of the two detectors' latest months. */
export function regimeState(r: Regime): DetectorState {
  const a = seriesNow(r.sell_through)?.state ?? 'quiet';
  const b = seriesNow(r.funnel_rate)?.state ?? 'quiet';
  if (a === 'confirmed' || b === 'confirmed') return 'confirmed';
  if (a === 'alert' || b === 'alert') return 'alert';
  return 'quiet';
}

/* i18n:keys */
export const REGIME_WORD: Record<DetectorState, string> = {
  quiet: 'No sign of a change',
  alert: 'Possible change: an alert',
  confirmed: 'A change is confirmed',
};
/* i18n:end */

export { unfinishedMonth };

/** The regime's level: tested against one known break, so Rough at best ("few cases"). */
export function regimeConfidence(): Confidence {
  return confidence({ tested: 1 });
}

function evidence(v: number[] | undefined): number | null {
  return v && v.length ? Math.round(v[v.length - 1] * 10) / 10 : null;
}

function seriesLine(x: T, name: string, s: Series, extra?: string): string {
  const now = seriesNow(s);
  if (!now) return '';
  const m = fmtMonth(now.month, x.lang);
  if (now.state !== 'quiet') {
    return x.tp('{name}: {state} in {m}.', { name, state: x.t(STATE_WORD[now.state]), m }) + (extra ? ' ' + extra : '');
  }
  const base = now.lastFired
    ? x.tp('{name}: no alert in {m}; the last alert was in {last}.', { name, m, last: fmtMonth(now.lastFired, x.lang) })
    : x.tp('{name}: no alert in {m}, nor in any month before it.', { name, m });
  return base + (extra ? ' ' + extra : '');
}

export const REGIME: NumberSpec<RegimeData> = {
  id: 'regime',
  cards: () => ['regime'],
  level: () => regimeConfidence().level,
  tip: (d, x) => x.tp('{state} - made by the market break detector - {level}',
                      { state: x.t(REGIME_WORD[regimeState(d.r)]), level: x.t(LEVEL_WORD[regimeConfidence().level]) }),
  sheet: (d, x) => {
    const { r } = d;
    const sell = seriesNow(r.sell_through);
    const fun = seriesNow(r.funnel_rate);
    const rec = breakRecord(r.funnel_rate, r.known_break);
    const sellRec = breakRecord(r.sell_through, r.known_break);
    const sellName = x.t('Share of listed cars that sell');
    const funName = x.t('Share of auction buys that reach the market');
    const unfinished = unfinishedMonth(r.sell_through, d.asof);
    const state = regimeState(r);

    const why = [
      seriesLine(x, sellName, r.sell_through),
      seriesLine(x, funName, r.funnel_rate, fun
        ? x.tp('It can be read only to {m}: a month of auction buys takes about {k} months to reach the lot.',
               { m: fmtMonth(fun.month, x.lang), k: FUNNEL_DELAY_MONTHS })
        : undefined),
    ].filter(Boolean).join(' ');

    const howSure: string[] = [];
    if (rec.lag != null) {
      howSure.push(x.tp('Tested against one break we already know about: in {m} the share of auction buys that reach the market dropped sharply. The detector first raised an alert {lag} months later, and raised alerts in {pct} of the other months.',
                        { m: fmtMonth(r.known_break, x.lang), lag: count(rec.lag),
                          pct: rec.falsePct == null ? '-' : pct(rec.falsePct) }));
      howSure.push(x.tp('Add the {k} months before that line can be read, and in real time a break on it shows up about {n} months late.',
                        { k: FUNNEL_DELAY_MONTHS, n: count(rec.lag + FUNNEL_DELAY_MONTHS) }));
    } else {
      howSure.push(x.tp('Tested against one break we already know about, in {m}: the detector has not raised an alert since.',
                        { m: fmtMonth(r.known_break, x.lang) }));
    }
    if (!sellRec.caught) {
      howSure.push(x.t('The share of listed cars that sell stayed quiet through that break, which is right: it was a supply problem, not a fall in demand.'));
    }
    if (sell && sell.firedMonths.length) {
      howSure.push(x.tp('On the share of listed cars that sell, it raised alerts in: {months}.',
                        { months: sell.firedMonths.map((m) => fmtMonth(m, x.lang)).join(', ') }));
    }

    const trail: TrailStep[] = [];
    if (sell) {
      trail.push({ label: x.tp('Share of listed cars that sold, {m}', { m: fmtMonth(sell.month, x.lang) }),
                   term: 'sell_through', value: sell.value, fmt: 'pct',
                   note: unfinished ? x.t('the month is not over yet') : undefined, warn: !!unfinished });
      trail.push({ label: 'Evidence of a fall in it', value: evidence(r.sell_through.s_down), fmt: 'plain',
                   note: x.tp('alert at {a}, confirmed at {c}', { a: r.sell_through.h_alert ?? 3, c: r.sell_through.h_confirm ?? 5 }) });
      trail.push({ label: 'Evidence of a rise in it', value: evidence(r.sell_through.s_up), fmt: 'plain' });
    }
    if (fun) {
      trail.push({ label: x.tp('Share of auction buys that reached the market, {m}', { m: fmtMonth(fun.month, x.lang) }),
                   value: fun.value, fmt: 'pct' });
      trail.push({ label: 'Evidence of a fall in it', value: evidence(r.funnel_rate.s_down), fmt: 'plain',
                   note: x.tp('alert at {a}, confirmed at {c}', { a: r.funnel_rate.h_alert ?? 3, c: r.funnel_rate.h_confirm ?? 5 }) });
      trail.push({ label: 'Evidence of a rise in it', value: evidence(r.funnel_rate.s_up), fmt: 'plain' });
    }

    const warnings: string[] = [];
    if (unfinished && d.asof) {
      warnings.push(x.tp('The latest month, {m}, is not over: the data runs to {date}. Its share sold is low because the month is unfinished, so read that last point as provisional.',
                         { m: fmtMonth(unfinished, x.lang), date: fmtDate(d.asof, x.lang) }));
    }
    if (state !== 'quiet') {
      warnings.push(x.t('A change is suspected: forecasts fitted on the months before it may be off until they catch up.'));
    }

    const first = (s: Series) => (s.month.length ? fmtMonth(s.month[0], x.lang) : '');
    const last = (s: Series) => (s.month.length ? fmtMonth(s.month[s.month.length - 1], x.lang) : '');
    return {
      title: x.t('Has the market changed?'),
      value: null,
      fmt: 'pct',
      missing: REGIME_WORD[state],
      date: sell?.month ?? null,
      confidence: regimeConfidence(),
      what: x.t('Two detectors watch for a lasting shift in the market: one on the share of listed cars that sell each month, one on the share of cars bought at auction that ever reach our lot.'),
      why,
      figure: <RegimeFigure d={d} />,
      trail,
      howSure,
      methods: [{ id: 'regime', role: 'made_by' }],
      data: [
        x.tp('Our lot in Rustavi: cars listed and sold each month, {from} to {to}.',
             { from: first(r.sell_through), to: last(r.sell_through) }),
        x.tp('Purchase records: cars bought at auction for Georgia, by auction month, {from} to {to}.',
             { from: first(r.funnel_rate), to: last(r.funnel_rate) }),
      ],
      warnings,
      technical: [
        `two-sided CUSUM on the standardised series; k (slack) = ${r.sell_through.k} sell-through, ${r.funnel_rate.k} funnel rate`,
        `h_alert = ${r.sell_through.h_alert ?? '-'}, h_confirm = ${r.sell_through.h_confirm ?? '-'}; warm-up ${WARMUP_MONTHS} months; break window ${BREAK_WINDOW_MONTHS} months`,
        `known break ${r.known_break}: funnel alert lag ${rec.lag ?? '-'} months, fires otherwise ${rec.falsePct == null ? '-' : Math.round(rec.falsePct * 100) + '%'}; sell-through caught it: ${sellRec.caught}`,
        `latest: sell-through ${sell?.month ?? '-'} ${sell?.value ?? '-'} (${sell?.state ?? '-'}); funnel ${fun?.month ?? '-'} ${fun?.value ?? '-'} (${fun?.state ?? '-'})`,
      ],
    };
  },
};
