import { LEVEL_WORD, confidence, fromAccuracy, pick } from '../../kit/explain';
import type {
  CardFull, Confidence, NumberSheetModel, NumberSpec, T,
} from '../../kit/explain';
import { count, date } from '../../kit/fmt';
import type { AiEvidence, Row } from '../../api/client';

/**
 * Number specs for the Learn pages (spec 5.3): every figure on #/learn/* is a <Num> that
 * opens one of these sheets. Built on the client from the payload already on screen.
 *
 *   ai.<metric>.<approach>   a score in the AI comparison (#/learn/ai): overall error,
 *                            against repeating last month, typical miss, direction right
 *   learn.tested             the worked example on #/learn/test: how many sales the resale
 *   learn.typical_miss         leader was tested on, its typical miss and how many of its
 *   learn.caught80             8-in-10 ranges caught the real price
 */

// ---- the AI comparison ---------------------------------------------------------------------

export type ScoreMetric = 'crps' | 'mase' | 'wape' | 'dir_hit';

/** What the AI page has on screen. `names` / `families` are already in the reader's language. */
export interface AiBoard {
  /** Best first (overall error). */
  rows: Row[];
  ev: AiEvidence | null;
  /** The method that came first (the evidence's leader when there is one). */
  leader: string;
  names: Record<string, string>;
  families: Record<string, string>;
}

const METRIC_TERM: Record<ScoreMetric, string> = {
  crps: 'crps', mase: 'mase', wape: 'mape', dir_hit: 'direction_hit',
};

/* i18n:keys */
const METRIC_TITLE: Record<ScoreMetric, string> = {
  crps: 'Overall error: {name}',
  mase: 'Against repeating last month: {name}',
  wape: 'Typical miss: {name}',
  dir_hit: 'Direction right: {name}',
};
const METRIC_WHAT: Record<ScoreMetric, string> = {
  crps: 'How far the whole forecast of this method, its middle and its range, was from what really sold, in cars a month for one car model. Lower is better. Method: {name}.',
  mase: 'The miss of this method divided by the miss of simply repeating last month. Below 1 would mean it beats that rule; four months ahead every method is above 1, so compare the rows with each other. Method: {name}.',
  wape: 'How far off this method typically was, as a share of what really sold. Lower is better. Method: {name}.',
  dir_hit: 'How often this method called the direction right: whether sales would go up or down. Higher is better. Method: {name}.',
};
const METRIC_TIP: Record<ScoreMetric, string> = {
  crps: 'Overall error of {name}, in cars a month for one model - lower is better - {level}',
  mase: 'Miss of {name} against repeating last month - lower is better - {level}',
  wape: 'Typical miss of {name} - lower is better - {level}',
  dir_hit: 'How often {name} called the direction right - {level}',
};
/* i18n:end */

function rowOf(d: AiBoard, approach: string): Row | undefined {
  return d.rows.find((r) => r.approach === approach);
}

function metricValue(r: Row | undefined, m: ScoreMetric): number | null {
  if (!r) return null;
  const v = r[m];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * How sure a score is. Every method here was scored on the same car models and months; the
 * typical miss and the 8-in-10 coverage decide the word, and the leader's comparison with
 * "repeat last month" counts when the evidence has it.
 */
export function scoreConfidence(d: AiBoard, approach: string): Confidence {
  const r = rowOf(d, approach);
  if (!r) return confidence({ hasResults: false });
  const ev = d.ev;
  const lvl = ev?.leader_vs_last_value;
  const beatsNaive = ev && approach === ev.leader && lvl && lvl.rel_hi != null && lvl.rel_lo != null
    ? lvl.rel_hi < 0 : null;
  return confidence({
    tested: ev?.n_keys != null ? ev.n_keys * ev.origins : null,
    typicalMiss: r.wape,
    coverage80: r.cov80,
    hasResults: true,
    beatsNaive,
  });
}

const specCache = new Map<string, NumberSpec<AiBoard>>();

/** The spec for one cell of the AI table. One spec per (metric, method), cached. */
export function scoreSpec(metric: ScoreMetric, approach: string): NumberSpec<AiBoard> {
  const key = `ai.${metric}.${approach}`;
  const hit = specCache.get(key);
  if (hit) return hit;
  const spec: NumberSpec<AiBoard> = {
    id: key,
    term: METRIC_TERM[metric],
    cards: () => [approach],
    level: (d) => scoreConfidence(d, approach).level,
    tip: (d, x) => {
      const conf = scoreConfidence(d, approach);
      return x.tp(METRIC_TIP[metric], { name: d.names[approach] ?? approach, level: x.t(LEVEL_WORD[conf.level]) });
    },
    sheet: (d, x) => scoreSheet(d, x, metric, approach),
  };
  specCache.set(key, spec);
  return spec;
}

function scoreSheet(d: AiBoard, x: T, metric: ScoreMetric, approach: string): NumberSheetModel {
  const r = rowOf(d, approach);
  const name = d.names[approach] ?? approach;
  const leaderName = d.names[d.leader] ?? d.leader;
  const rank = d.rows.findIndex((row) => row.approach === approach) + 1;
  const ev = d.ev;
  const howSure: string[] = [];
  if (rank > 0) howSure.push(x.tp('Ranked {r} of {n} on overall error.', { r: rank, n: d.rows.length }));
  if (approach === d.leader) {
    howSure.push(x.t('It came first.'));
    if (ev && ev.indistinguishable.length) {
      howSure.push(x.tp('{n} other methods could not be told apart from it.', { n: count(ev.indistinguishable.length) }));
    }
  } else if (ev?.indistinguishable.includes(approach)) {
    howSure.push(x.tp('It could not be told apart from the method that came first: {leader}.', { leader: leaderName }));
  } else if (ev?.clearly_behind.includes(approach)) {
    howSure.push(x.tp('It is clearly behind the method that came first: {leader}.', { leader: leaderName }));
  }
  const data: string[] = [];
  if (ev?.n_keys != null) {
    data.push(x.tp('Tested on {k} car models over {o} forecast months, every method on the same ones.', {
      k: count(ev.n_keys), o: count(ev.origins) }));
  }
  data.push(x.t('Each test used 18 months to learn, 4 to forecast and 6 held back.'));
  const leaderValue = approach === d.leader ? null : metricValue(rowOf(d, d.leader), metric);
  return {
    title: x.tp(METRIC_TITLE[metric], { name }),
    value: metricValue(r, metric),
    fmt: metric === 'wape' || metric === 'dir_hit' ? 'pct' : 'plain',
    missing: 'not available',
    confidence: scoreConfidence(d, approach),
    what: x.tp(METRIC_WHAT[metric], { name }),
    why: x.t('Every method on this page was tested on the same car models and the same months, so the rows can be compared with each other but not with the Track record.'),
    howSure,
    methods: [
      { id: approach, role: 'made_by' },
      ...(approach !== d.leader ? [{ id: d.leader, role: 'other' as const, value: leaderValue }] : []),
    ],
    data,
    technical: [
      `metric: ${metric}`,
      'leaderboard: supply=ai',
      ...(ev ? [`evidence: ${ev.tag}, leader ${ev.leader}, level ${ev.leader_vs_last_value.level ?? '-'}`] : []),
    ],
  };
}

// ---- the worked example on #/learn/test ----------------------------------------------------

/** The resale leader's card with its live accuracy, and its reader name. */
export interface TestFacts { card: CardFull; name: string }

function acc(d: TestFacts) { return d.card.accuracy ?? null; }

function testSheet(d: TestFacts, x: T, title: string, value: number | null, fmt: 'count' | 'pct', what: string): NumberSheetModel {
  const a = acc(d);
  const test = (d.card.data?.test ?? null) as { rows_learned_from?: number; time_blocks?: number } | null;
  const data: string[] = [];
  if (test?.rows_learned_from != null) {
    data.push(x.tp('It learned from {n} of our sales.', { n: count(test.rows_learned_from) }));
  }
  if (test?.time_blocks != null) {
    data.push(x.tp('It was tested in {n} blocks of time, each one on sales it had not seen.', { n: count(test.time_blocks) }));
  }
  if (a?.computed_at) data.push(x.tp('Test run on {date}.', { date: date(a.computed_at, x.lang) }));
  return {
    title, value, fmt, missing: 'not available',
    confidence: fromAccuracy(a),
    what,
    howSure: a?.sentence ? [pick(a.sentence, x.lang).text] : [],
    methods: [{ id: d.card.id, role: 'made_by' }],
    data,
    technical: [`card: ${d.card.id}`, ...(a?.source ? [`source: ${String(a.source)}`] : [])],
  };
}

export const TESTED: NumberSpec<TestFacts> = {
  id: 'learn.tested', term: 'backtest',
  cards: (d) => [d.card.id],
  level: (d) => fromAccuracy(acc(d)).level,
  tip: (d, x) => x.tp('How many past sales {name} was tested on', { name: d.name }),
  sheet: (d, x) => testSheet(d, x, x.t('Tested on'), acc(d)?.tested ?? null, 'count',
    x.tp('Each of these sales had already happened. The method priced the car without seeing its real price, and we compared. Method: {name}.', { name: d.name })),
};

export const TYPICAL_MISS: NumberSpec<TestFacts> = {
  id: 'learn.typical_miss', term: 'mape',
  cards: (d) => [d.card.id],
  level: (d) => fromAccuracy(acc(d)).level,
  tip: (d, x) => x.tp('How far off {name} typically was from the real sale price', { name: d.name }),
  sheet: (d, x) => testSheet(d, x, x.t('typical miss'), acc(d)?.typical_miss ?? null, 'pct',
    x.tp('How far its price was from the real sale price, as a share of that price: half of its misses were smaller than this, half larger. Method: {name}.', { name: d.name })),
};

export const CAUGHT_80: NumberSpec<TestFacts> = {
  id: 'learn.caught80', term: 'coverage',
  cards: (d) => [d.card.id],
  level: (d) => fromAccuracy(acc(d)).level,
  tip: (d, x) => x.tp('How many real prices the 8-in-10 range of {name} caught, out of 100', { name: d.name }),
  sheet: (d, x) => testSheet(d, x, x.t('8 in 10 caught'), acc(d)?.coverage_80 ?? null, 'pct',
    x.tp('Its 8-in-10 range should catch 80 of every 100 real prices. This is how many it caught. Method: {name}.', { name: d.name })),
};

export const TEST_SPECS = { TESTED, TYPICAL_MISS, CAUGHT_80 };

