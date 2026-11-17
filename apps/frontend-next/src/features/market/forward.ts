/**
 * What the Market screens read off a live forecast (/api/forward) and its test record
 * (the `forward` registry card's live accuracy block). Pure functions: no React, no fetch.
 *
 * Two facts shape everything here, both measured on the live answers (2026-10-20, :8099):
 *
 *  1. A live forecast is always an "arrivals forecast too" forecast: the cars that will be
 *     listed next month are still at auction or on a ship. So its test record is the
 *     supply-forecast backtest's, and the Market screen offers no "we already know them"
 *     choice. /api/forward takes no such parameter (spec 4.11: selectors show only what the
 *     endpoint returns).
 *  2. No test covers the months a live forecast is about (`health.no_backtest_here`), so
 *     every forward verdict carries the fixed line "this is about months no test has seen
 *     yet", and its confidence is Rough at best until a method beats "repeat last month"
 *     with separated intervals (spec 4.11, 5.6).
 */
import type { Forward } from '../../api/client';
import type { Confidence } from '../../kit/explain/types';
import { confidence, COVERAGE_LOW } from '../../kit/explain/confidence';
import { CHANCE_LIKELY, CHANCE_UNLIKELY } from '../../kit/ui/ChanceMeter';

/** A paired difference with its 95% interval, as the registry serves it. */
export interface Paired {
  diff: number; lo: number; hi: number; rel?: number; rel_lo?: number; rel_hi?: number;
  n_origins?: number; n_batches?: number; level?: number;
}

/**
 * One tested default from the `forward` card's live accuracy (`accuracy.defaults[]`):
 * the supply-forecast backtest of the method a live forecast runs at one level.
 */
export interface ForwardTest {
  approach: string;
  grain: string;
  supply?: string;
  series?: number;
  forecast_dates?: number;
  first?: string;
  last?: string;
  rank?: number | null;
  of?: number | null;
  crps?: number | null;
  mase?: number | null;
  wape?: number | null;
  coverage_50?: number | null;
  coverage_80?: number | null;
  direction_hit?: number | null;
  leader?: string | null;
  told_apart_from_leader?: boolean | null;
  vs_leader?: Paired | null;
  vs_repeat_last_month?: Paired | null;
}

/** The test record that matches what this forecast actually ran, or null. */
export function matchTest(accuracy: unknown, f: Forward): ForwardTest | null {
  const defaults = (accuracy as { defaults?: ForwardTest[] } | null | undefined)?.defaults;
  if (!Array.isArray(defaults)) return null;
  return defaults.find((d) => d.grain === f.grain && d.approach === f.approach) ?? null;
}

/** How the test-record lookup went, so the screen can say "could not load" in words. */
export type TestState = 'loading' | 'ok' | 'none' | 'failed';

/** Everything a forward verdict, row or sheet needs. Built once per forecast. */
export interface ForwardView {
  f: Forward;
  test: ForwardTest | null;
  testState: TestState;
  /** Where the forecast is for, already translated: "the whole market" / "Sedan". */
  scope: string;
}

// ---- direction ------------------------------------------------------------------------

/**
 * The backend's flat band (demandlab.metrics.direction): a path whose least-squares slope
 * is under 2% of its own mean a month counts as flat. Kept identical so the client's
 * "falling" share means what the server's "rising" share means.
 */
export const FLAT_SLOPE = 0.02;

/** Sign of the least-squares slope through one path: +1, 0 or -1 (as the server does). */
export function pathDirection(v: number[]): number {
  if (v.length < 2 || !v.every(Number.isFinite)) return 0;
  const n = v.length;
  const mx = (n - 1) / 2;
  const my = v.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (i - mx) * (v[i] - my); sxx += (i - mx) ** 2; }
  const slope = sxx ? sxy / sxx : 0;
  const scale = Math.max(Math.abs(my), 1e-9);
  return Math.abs(slope) / scale < FLAT_SLOPE ? 0 : Math.sign(slope);
}

/**
 * Share of the stored paths that fall. The server reports only the rising share; the 40
 * stored paths are spread evenly across all 500 by their total, so their slopes are a fair
 * sample. null without stored paths.
 */
export function pFalling(f: Forward): number | null {
  const p = f.paths ?? [];
  if (!p.length) return null;
  return p.filter((row) => pathDirection(row) < 0).length / p.length;
}

export type Direction = 'rising' | 'falling' | 'flat' | 'close';

/**
 * Is the up-or-down call itself better than a coin toss in testing? The test's
 * direction_hit is a share of `forecast_dates x series` calls; the call counts as shown
 * only when the lower end of its 95% interval (normal approximation) is above one half.
 * No hand-picked threshold: with 36 calls a 51% hit rate is a coin toss, with 2,000 it
 * would not be. Returns null when the test record does not say.
 */
export function directionShown(test: ForwardTest | null): boolean | null {
  const p = test?.direction_hit;
  if (p == null) return null;
  const n = Math.max((test?.forecast_dates ?? 0) * (test?.series ?? 1), 1);
  const lo = p - 1.96 * Math.sqrt((p * (1 - p)) / n);
  return lo > 0.5;
}

/**
 * The verdict word (spec 4.11): rising at 65 in 100 or more rising paths, falling at 65 in
 * 100 or more falling paths, flat when most paths are flat, otherwise too close to call.
 * When the test shows the up-or-down call is no better than a coin toss, the word is
 * "too close to call" whatever the paths say: a figure the data flags as unreliable is not
 * printed, the reason is (principle 4).
 */
export function direction(v: ForwardView): Direction {
  if (directionShown(v.test) === false) return 'close';
  const up = v.f.p_rising;
  const down = pFalling(v.f);
  if (up >= CHANCE_LIKELY) return 'rising';
  if (down != null && down >= CHANCE_LIKELY) return 'falling';
  if (down == null) return up <= CHANCE_UNLIKELY ? 'flat' : 'close';
  if (up <= CHANCE_UNLIKELY && down <= CHANCE_UNLIKELY) return 'flat';
  return 'close';
}

/* i18n:keys */
export const DIRECTION_WORD: Record<Direction, string> = {
  rising: 'Rising', falling: 'Falling', flat: 'Flat', close: 'Too close to call',
};
/** The same, lower case, for list rows. */
export const DIRECTION_ROW: Record<Direction, string> = {
  rising: 'rising', falling: 'falling', flat: 'flat', close: 'too close to call',
};
/* i18n:end */

/** Shape + word, never colour alone (spec 7): ^ / - / v. */
export const DIRECTION_ARROW: Record<Direction, string> = {
  rising: '↑', falling: '↓', flat: '→', close: '↕',
};

// ---- level and range ------------------------------------------------------------------

/** Most likely cars a month, averaged over the forecast window. */
export function perMonth(f: Forward): number {
  return f.total_median / Math.max(f.months.length, 1);
}

/**
 * The 8-in-10 range of the window's monthly average, from the 40 stored paths. They are
 * picked evenly across all 500 by total, so the 10th and 90th of them are the totals'
 * 10th and 90th percentiles to within one path. null without stored paths.
 */
export function monthlyRange(f: Forward): { lo: number; hi: number } | null {
  const p = f.paths ?? [];
  if (p.length < 5) return null;
  const totals = p.map((row) => row.reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  const at = (q: number) => totals[Math.round(q * (totals.length - 1))];
  const n = Math.max(f.months.length, 1);
  return { lo: at(0.1) / n, hi: at(0.9) / n };
}

/** The last complete months before the forecast, as many as the forecast is long. */
export function lastWindow(f: Forward): { months: string[]; sold: number[]; total: number } | null {
  const k = f.months.length;
  if (f.history_sold.length < k || !k) return null;
  const months = f.history_months.slice(-k);
  const sold = f.history_sold.slice(-k);
  return { months, sold, total: sold.reduce((a, b) => a + b, 0) };
}

/** Next window against the last one, as a share (−0.12 = 12% fewer). */
export function change(f: Forward): number | null {
  const w = lastWindow(f);
  if (!w || w.total <= 0) return null;
  return f.total_median / w.total - 1;
}

// ---- confidence -----------------------------------------------------------------------

/** Did the method beat repeating last month, with an interval that excludes no difference? */
export function beatsNaive(test: ForwardTest | null): boolean {
  const v = test?.vs_repeat_last_month;
  // Negative diff = less error than repeating last month. Separated = the whole interval.
  return !!v && v.hi < 0;
}

/** Worse than repeating last month, with the whole interval above zero. */
export function worseThanNaive(test: ForwardTest | null): boolean {
  const v = test?.vs_repeat_last_month;
  return !!v && v.lo > 0;
}

/**
 * The confidence of a forward verdict (spec 5.6 via shared confidence()).
 * Rough at best until the method beats "repeat last month" with separated intervals;
 * the inputs are the supply-forecast test of the method that actually ran.
 */
export function forwardConfidence(v: ForwardView): Confidence {
  const { f, test } = v;
  return confidence({
    hasResults: f.accuracy?.available ?? false,
    tested: test ? (test.forecast_dates ?? 0) * (test.series ?? 1) : f.accuracy?.origins ?? null,
    typicalMiss: test?.wape ?? f.accuracy?.wape ?? null,
    coverage80: test?.coverage_80 ?? null,
    beatsNaive: beatsNaive(test),
  });
}

// ---- warnings -------------------------------------------------------------------------

export type WarningCode = 'range_narrow' | 'worse_than_naive' | 'coin_toss' | 'supply_uncertain' | 'degraded'
  | 'test_unknown';

/**
 * Decision-changing warnings for a forward verdict: never folded (principle 5). Each is a
 * code; the screen writes the sentence (warningText) so both languages say it.
 */
export function warningCodes(v: ForwardView): WarningCode[] {
  const out: WarningCode[] = [];
  const cov = v.test?.coverage_80;
  if (cov != null && cov < COVERAGE_LOW) out.push('range_narrow');
  if (worseThanNaive(v.test)) out.push('worse_than_naive');
  if (directionShown(v.test) === false) out.push('coin_toss');
  if (v.testState === 'failed' || (v.testState === 'ok' && !v.test)) out.push('test_unknown');
  if (v.f.health?.supply_uncertain) out.push('supply_uncertain');
  if (v.f.degraded || v.f.health?.degraded) out.push('degraded');
  return out;
}

/* i18n:keys */
export const WARNING_TEXT: Record<WarningCode, string> = {
  range_narrow: 'In testing, its 8-in-10 range caught only {n} in 100 real months: the real range is wider than the one shown.',
  worse_than_naive: 'In testing, this method did worse than simply repeating last month.',
  coin_toss: 'In testing, its rising-or-falling call was right {n} times in 100: no better than a coin toss, so we do not call a direction.',
  test_unknown: 'Its test record could not be loaded, so how often it was right is not shown.',
  supply_uncertain: 'The arrivals forecast and recent sales disagree about the level by more than we allow: treat this as a warning about the arrivals data, not about demand.',
  degraded: 'One method in this forecast could not run, and a simpler one stood in for it.',
};
/* i18n:end */

/** Values for each warning's placeholders. */
export function warningVars(code: WarningCode, v: ForwardView): Record<string, string | number> {
  if (code === 'range_narrow') return { n: Math.round((v.test?.coverage_80 ?? 0) * 100) };
  if (code === 'coin_toss') return { n: Math.round((v.test?.direction_hit ?? 0) * 100) };
  return {};
}

/** The warnings as sentences, through the caller's tp. */
export function warningText(v: ForwardView, tp: (k: string, vars: Record<string, string | number>) => string): string[] {
  return warningCodes(v).map((c) => tp(WARNING_TEXT[c], warningVars(c, v)));
}

/** The levels and keys /api/forward can answer, from /api/meta (no unit panel today). */
export function forwardLevels(meta: { grains: string[]; segments: string[] } | null | undefined) {
  const grains = meta?.grains ?? ['market'];
  return {
    market: grains.includes('market'),
    segments: grains.includes('segment') ? meta?.segments ?? [] : [],
    units: grains.includes('unit'),
  };
}
