/**
 * The Market and Track-record numbers (spec 5.3): one NumberSpec per figure, each a pure
 * function of the payload already on screen. Owner: WP5.
 *
 *   forward_total   cars sold a month, next 4 months   (forward, the method that ran)
 *   chance_rising   N in 100 that sales climb          (forward)
 *   forward_change  next 4 months against the last 4   (forward)
 *   record_score    one cell of the track-record tables (the method's own card)
 *   record_total / record_actual / record_miss         a past month's four-month total
 *   record_step     one line of "What pushed the number" (the server's own sentence)
 *
 * Every sentence goes through x.t / x.tp, so its Georgian lives in i18n/ka/market.ts.
 */
import type { Explanation, Replay } from '../../api/client';
import { count, month as monthOf, pct, ratio } from '../../kit/fmt';
import type { Fmt } from '../../kit/fmt';
import { confidence, fixed, LEVEL_WORD } from '../../kit/explain/confidence';
import type { Confidence, MethodMention, NumberSpec, T, TrailStep } from '../../kit/explain/types';
import { methodName, scoreHint, scoreLabel } from '../../lib/words';
import {
  beatsNaive, change, directionShown, forwardConfidence, lastWindow, monthlyRange, perMonth,
  warningText, worseThanNaive,
} from './forward';
import type { ForwardView } from './forward';

/** Paths simulated per forecast (demandlab.backtest.N_PATHS); 40 of them are stored. */
export const N_PATHS = 500;

const mname = (id: string, x: T) => x.t(methodName(id));

/** The made-by line for a forward answer: every member of the plan, then the rule's pick. */
function forwardMethods(v: ForwardView): MethodMention[] {
  const f = v.f;
  const out: MethodMention[] = (f.members?.length ? f.members : [f.approach]).map((id) => ({ id, role: 'made_by' as const }));
  if (f.policy_pick && f.policy_pick !== f.approach) {
    const pv = f.policy_vs_default;
    out.push({ id: f.policy_pick, role: 'next_best', toldApart: pv ? !(pv.lo < 0 && pv.hi > 0) : null });
  }
  return out;
}

/** "How sure" sentences shared by every forward number. */
function forwardHowSure(v: ForwardView, x: T): string[] {
  const out: string[] = [];
  const t = v.test;
  if (t) {
    if (t.coverage_80 != null) {
      out.push(x.tp('In testing, its 8-in-10 range caught {n} in 100 real months.', { n: Math.round(t.coverage_80 * 100) }));
    }
    if (t.wape != null) out.push(x.tp('It was typically off by {miss} of the cars sold.', { miss: pct(t.wape) }));
    if (t.crps != null) out.push(x.tp('Overall error: off by about {n} cars a month.', { n: count(t.crps) }));
    if (beatsNaive(t)) out.push(x.t('It clearly beat simply repeating last month.'));
    else if (worseThanNaive(t)) out.push(x.t('It did clearly worse than simply repeating last month.'));
    else if (t.vs_repeat_last_month) out.push(x.t('It could not be told apart from simply repeating last month.'));
    if (t.rank != null && t.of != null && t.leader && t.leader !== t.approach) {
      out.push(x.tp('On the full test it ranked {rank} of {of}. The leader there was {leader}.',
                    { rank: t.rank, of: t.of, leader: mname(t.leader, x) }));
    }
  } else if (v.testState === 'loading') {
    out.push(x.t('Checking the test results…'));
  }
  const newest = v.f.health?.newest_scored_origin;
  out.push(newest
    ? x.tp('This is about months no test has seen yet: the newest tested forecast date is {m}.', { m: monthOf(newest, x.lang) })
    : x.t('This is about months no test has seen yet.'));
  return out;
}

function forwardData(v: ForwardView, x: T): string[] {
  const f = v.f;
  const out: string[] = [];
  if (f.history_months.length) {
    out.push(x.tp('Sales from our own records, {from} to {to}.', {
      from: monthOf(f.history_months[0], x.lang), to: monthOf(f.history_months[f.history_months.length - 1], x.lang),
    }));
  }
  out.push(x.t('Cars arriving are forecast too: the cars that will be listed are still at auction or on a ship.'));
  const t = v.test;
  if (t?.forecast_dates && t.first && t.last) {
    out.push(x.tp('Tested on {n} past forecast dates, {from} to {to}, with arrivals forecast too.', {
      n: count(t.forecast_dates), from: monthOf(t.first, x.lang), to: monthOf(t.last, x.lang),
    }));
  }
  return out;
}

function forwardTechnical(v: ForwardView): string[] {
  const f = v.f;
  const t = v.test;
  const out = [
    `approach=${f.approach} source=${f.approach_source} members=${(f.members ?? []).join('+')} weights=${(f.weights ?? []).join('/')}`,
    `origin=${f.origin} grain=${f.grain} key=${f.key} supply_scale=${f.supply_scale} interval_scale=${f.interval_scale ?? '-'}`,
    `p_rising=${f.p_rising} total_median=${f.total_median}`,
  ];
  if (f.policy_reason) out.push(`policy: ${f.policy_reason}`);
  if (t) out.push(`test: crps=${t.crps} mase=${t.mase} wape=${t.wape} cov50=${t.coverage_50} cov80=${t.coverage_80} dir_hit=${t.direction_hit} n=${t.forecast_dates}x${t.series}`);
  if (f.degraded) out.push(`degraded: ${f.degraded}`);
  return out;
}

const forwardCards = (v: ForwardView) => ['forward', ...(v.f.members?.length ? v.f.members : [v.f.approach])];

// ---- forward_total ----------------------------------------------------------------------

export const FORWARD_TOTAL: NumberSpec<ForwardView> = {
  id: 'forward_total',
  term: 'horizon',
  cards: forwardCards,
  level: (v) => forwardConfidence(v).level,
  tip: (v, x) => x.tp('Most likely cars sold a month over the next {n} months - made by {m} - {level}', {
    n: v.f.months.length, m: mname(v.f.approach, x), level: x.t(LEVEL_WORD[forwardConfidence(v).level]),
  }),
  sheet: (v, x) => {
    const f = v.f;
    const n = f.months.length;
    const range = monthlyRange(f);
    const trail: TrailStep[] = f.months.map((m, i) => ({
      label: monthOf(m, x.lang), value: f.median[i], fmt: 'count' as Fmt,
      note: x.tp('8 in 10: {lo} - {hi}', { lo: count(f.q10[i]), hi: count(f.q90[i]) }),
    }));
    trail.push({
      label: x.tp('Most likely total over the {n} months', { n }), value: f.total_median, fmt: 'count', sign: '=',
      note: x.t('the middle of the simulated totals, so it need not equal the months added up'),
    });
    trail.push({ label: x.t('A month'), value: perMonth(f), fmt: 'count', note: x.tp('the total divided by {n}', { n }) });
    const howSure = forwardHowSure(v, x);
    if (range) {
      howSure.unshift(x.tp('8 in 10 of the simulated futures average between {lo} and {hi} cars a month.',
                           { lo: count(range.lo), hi: count(range.hi) }));
    }
    return {
      title: x.tp('Cars sold a month, next {n} months', { n }),
      value: perMonth(f), fmt: 'count', date: f.months[0],
      confidence: forwardConfidence(v),
      what: x.tp('The most likely number of cars sold a month in {scope}, {from} to {to}.', {
        scope: v.scope, from: monthOf(f.months[0], x.lang), to: monthOf(f.months[n - 1], x.lang),
      }),
      why: x.tp('{n} months ahead is how far every method here was tested.', { n }),
      trail, howSure, methods: forwardMethods(v), data: forwardData(v, x),
      warnings: warningText(v, x.tp), technical: forwardTechnical(v),
    };
  },
};

// ---- chance_rising ----------------------------------------------------------------------

export const CHANCE_RISING: NumberSpec<ForwardView> = {
  id: 'chance_rising',
  term: 'chance_rising',
  cards: forwardCards,
  level: (v) => forwardConfidence(v).level,
  tip: (v, x) => (directionShown(v.test) === false
    ? x.t('Chance that sales climb - not shown: in testing the up-or-down call was no better than a coin toss')
    : x.tp('Chance that sales climb over the next {n} months - made by {m} - {level}', {
      n: v.f.months.length, m: mname(v.f.approach, x), level: x.t(LEVEL_WORD[forwardConfidence(v).level]),
    })),
  sheet: (v, x) => {
    const f = v.f;
    const withheld = directionShown(v.test) === false;
    const howSure = forwardHowSure(v, x);
    const hit = v.test?.direction_hit;
    if (hit != null) {
      howSure.unshift(x.tp('In testing, its rising-or-falling call was right {n} times in 100.', { n: Math.round(hit * 100) }));
    }
    return {
      title: x.tp('Chance sales climb, next {n} months', { n: f.months.length }),
      value: withheld ? null : f.p_rising, fmt: 'chance',
      missing: 'not shown: in testing the up-or-down call was no better than a coin toss',
      date: f.months[0],
      confidence: forwardConfidence(v),
      what: x.tp('Of {n} simulated futures for {scope}, the share in which sales climb across the months. A path that barely moves counts as flat, not rising.', {
        n: count(N_PATHS), scope: v.scope,
      }),
      why: x.t('Likely at 65 in 100 or more, unlikely at 35 or fewer, and too close to call in between.'),
      trail: withheld ? undefined : [
        { label: x.t('Simulated futures'), value: N_PATHS, fmt: 'count' },
        { label: x.t('Futures in which sales climb'), value: Math.round(f.p_rising * N_PATHS), fmt: 'count' },
        { label: x.t('Out of 100'), value: f.p_rising, fmt: 'chance', sign: '=' },
      ],
      howSure, methods: forwardMethods(v), data: forwardData(v, x),
      warnings: warningText(v, x.tp), technical: forwardTechnical(v),
    };
  },
};

// ---- forward_change ---------------------------------------------------------------------

export const FORWARD_CHANGE: NumberSpec<ForwardView> = {
  id: 'forward_change',
  term: 'horizon',
  cards: forwardCards,
  level: (v) => forwardConfidence(v).level,
  tip: (v, x) => x.tp('The next {n} months against the last {n} complete months - made by {m} - {level}', {
    n: v.f.months.length, m: mname(v.f.approach, x), level: x.t(LEVEL_WORD[forwardConfidence(v).level]),
  }),
  sheet: (v, x) => {
    const f = v.f;
    const n = f.months.length;
    const w = lastWindow(f);
    const trail: TrailStep[] = [];
    if (w) {
      w.months.forEach((m, i) => trail.push({ label: monthOf(m, x.lang), value: w.sold[i], fmt: 'count', note: x.t('sold') }));
      trail.push({ label: x.tp('Sold in the last {n} complete months', { n }), value: w.total, fmt: 'count', sign: '=' });
    }
    trail.push({ label: x.tp('Most likely in the next {n} months', { n }), value: f.total_median, fmt: 'count',
                 child: { spec: FORWARD_TOTAL, data: v } });
    trail.push({ label: x.t('Change'), value: change(f), fmt: 'pct_delta', sign: '=' });
    return {
      title: x.tp('Next {n} months against the last {n}', { n }),
      value: change(f), fmt: 'pct_delta', date: f.months[0],
      missing: 'not available',
      confidence: forwardConfidence(v),
      what: w
        ? x.tp('The most likely sales in {scope} over the next {n} months, against what sold from {from} to {to}.', {
          scope: v.scope, n, from: monthOf(w.months[0], x.lang), to: monthOf(w.months[w.months.length - 1], x.lang),
        })
        : x.t('There are not enough complete months before the forecast to compare against.'),
      trail, howSure: forwardHowSure(v, x), methods: forwardMethods(v), data: forwardData(v, x),
      warnings: warningText(v, x.tp), technical: forwardTechnical(v),
    };
  },
};

export const MARKET_NUMBERS = { FORWARD_TOTAL, CHANCE_RISING, FORWARD_CHANGE };

// ---- track record -----------------------------------------------------------------------

/** One cell of a track-record table: a method's score over the test, or on one month. */
export interface ScoreData {
  approach: string;
  metric: 'crps' | 'mase' | 'wape' | 'dir' | 'cov80';
  value: number | null;
  /** 'board': averaged over every month tested since `since`; 'month': one forecast date. */
  scope: 'board' | 'month';
  since?: string;
  origin?: string;
  /** The rest of the method's scores, for its confidence. */
  wape?: number | null;
  cov80?: number | null;
  mase?: number | null;
}

export const SCORE_FMT: Record<ScoreData['metric'], Fmt> = {
  crps: 'count', mase: 'ratio', wape: 'pct', dir: 'pct', cov80: 'chance',
};

/**
 * A score is a measurement, not a forecast. Its level is the method's own, judged from
 * its scores: a method that does not beat repeating last month is at best Rough.
 */
export function scoreConfidence(d: { wape?: number | null; cov80?: number | null; mase?: number | null }): Confidence {
  return confidence({
    hasResults: true,
    typicalMiss: d.wape ?? null,
    coverage80: d.cov80 ?? null,
    beatsNaive: d.mase != null && d.mase >= 1 ? false : null,
  });
}

/** The cell text in its unit (spec 4.13: "off by about 3 cars a month", never "3.12"). */
export function scoreText(d: ScoreData, x: T): string {
  if (d.value == null) return x.t('not available');
  switch (d.metric) {
    case 'crps': return x.tp('about {n} cars a month', { n: count(d.value) });
    case 'mase': return x.tp('{r} - {word}', { r: ratio(d.value), word: d.value < 1 ? x.t('better') : x.t('worse') });
    case 'wape': return pct(d.value);
    case 'dir': return pct(d.value);
    case 'cov80': return x.tp('{n} in 100', { n: Math.round(d.value * 100) });
  }
}

export const RECORD_SCORE: NumberSpec<ScoreData> = {
  id: 'record_score',
  cards: (d) => [d.approach],
  level: (d) => scoreConfidence(d).level,
  tip: (d, x) => x.tp('{score} of {m}', { score: scoreLabel(d.metric, x.t), m: mname(d.approach, x) }),
  sheet: (d, x) => ({
    title: x.tp('{m}: {score}', { m: mname(d.approach, x), score: scoreLabel(d.metric, x.t) }),
    value: d.value, fmt: SCORE_FMT[d.metric],
    confidence: scoreConfidence(d),
    what: scoreHint(d.metric, x.t),
    why: d.scope === 'board'
      ? (d.since
        ? x.tp('Averaged over every month tested since {m}, the same months for every method.', { m: monthOf(d.since, x.lang) })
        : x.t('Averaged over every month tested, the same months for every method.'))
      : x.tp('For one forecast date, {m}, and the four months after it.', { m: monthOf(d.origin ?? '', x.lang) }),
    howSure: [x.t('This is a measured score, not a forecast. The level beside it is how far this method can be trusted, judged by its own scores.')],
    methods: [{ id: d.approach, role: 'made_by' }],
    technical: [`${d.metric}=${d.value} approach=${d.approach} scope=${d.scope}`],
  }),
};

/** A past month's four-month total: what the method expected, what sold, the gap. */
export type ReplayKind = 'total' | 'actual' | 'miss';
export interface ReplayData { r: Replay; kind: ReplayKind }

function replayValue(d: ReplayData): number {
  const tr = d.r.trend;
  return d.kind === 'total' ? tr.total_forecast : d.kind === 'actual' ? tr.total_actual : tr.total_forecast - tr.total_actual;
}

/* i18n:keys */
const REPLAY_TITLE: Record<ReplayKind, string> = {
  total: 'Cars we expected to sell in those 4 months',
  actual: 'Cars that actually sold in those 4 months',
  miss: 'How far off we were',
};
/* i18n:end */

export const RECORD_TOTAL: NumberSpec<ReplayData> = {
  id: 'record_total',
  cards: (d) => [d.r.approach],
  level: (d) => scoreConfidence({ wape: d.r.scores.wape, mase: d.r.scores.mase }).level,
  tip: (d, x) => x.tp('{what} - pretending it was {m} - made by {method}', {
    what: x.t(REPLAY_TITLE[d.kind]), m: monthOf(d.r.origin, x.lang), method: mname(d.r.approach, x),
  }),
  sheet: (d, x) => {
    const tr = d.r.trend;
    return {
      title: x.t(REPLAY_TITLE[d.kind]),
      value: replayValue(d), fmt: d.kind === 'miss' ? 'plain' : 'count',
      date: d.r.forecast.month[0],
      confidence: d.kind === 'actual' ? fixed('solid') : scoreConfidence({ wape: d.r.scores.wape, mase: d.r.scores.mase }),
      what: x.tp('Pretending it was {m}, {method} was asked for the next four months. These months have since happened, so the forecast can be checked.', {
        m: monthOf(d.r.origin, x.lang), method: mname(d.r.approach, x),
      }),
      trail: [
        { label: x.t('We expected to sell'), value: tr.total_forecast, fmt: 'count' },
        { label: x.t('Actually sold'), value: tr.total_actual, fmt: 'count', sign: '-' },
        { label: x.t('How far off we were'), value: tr.total_forecast - tr.total_actual, fmt: 'plain', sign: '=',
          note: x.t('more than sold is positive, fewer is negative') },
      ],
      howSure: [x.tp('On this one forecast date it was typically off by {miss} of the cars sold.', { miss: pct(d.r.scores.wape) })],
      methods: [{ id: d.r.approach, role: 'made_by' }],
      technical: [`crps=${d.r.scores.crps} mase=${d.r.scores.mase} wape=${d.r.scores.wape} p_rising=${d.r.trend.p_rising}`],
    };
  },
};

/** One line of "What pushed the number": the server's own sentence for one month. */
export interface StepData { e: Explanation; i: number }

/** Server prose that is still English on a Georgian page is marked, never passed off (spec 8.6). */
export function isEnglishOn(lang: string, s: string): boolean {
  return lang === 'ka' && !/[Ⴀ-ჿ]/.test(s);
}

export const RECORD_STEP: NumberSpec<StepData> = {
  id: 'record_step',
  cards: (d) => [d.e.approach],
  level: (d) => confidence({ hasResults: true, signalTier: d.e.signal ?? null }).level,
  tip: (d, x) => x.tp('Cars sold in {m}, as forecast - made by {method}', {
    m: monthOf(d.e.steps[d.i]?.label ?? '', x.lang), method: mname(d.e.approach, x),
  }),
  sheet: (d, x) => {
    const s = d.e.steps[d.i];
    const sentence = s?.sentence ?? '';
    return {
      title: x.tp('Cars sold in {m}, as forecast', { m: monthOf(s?.label ?? '', x.lang) }),
      value: s ? s.value : null, fmt: 'count', date: s?.label ?? null,
      confidence: confidence({ hasResults: true, signalTier: d.e.signal ?? null }),
      what: sentence + (isEnglishOn(x.lang, sentence) ? ' ' + x.t('(English)') : ''),
      why: x.t('Every line comes from the calculation itself: cars on the lot that month, the share that sells, and the cars sold.'),
      methods: [{ id: d.e.approach, role: 'made_by' }],
      technical: [`label=${s?.label} value=${s?.value} unit=${s?.unit} signal=${d.e.signal ?? '-'}`],
    };
  },
};
