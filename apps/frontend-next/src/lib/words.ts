import { count, parseDay } from '../kit/fmt';
import { monthShort } from '../kit/i18n';
import type { Lang } from '../kit/i18n';

/**
 * The project's vocabulary, translated once.
 *
 * Every term on the left of these maps is real and precise and belongs in the
 * code. None of it belongs on screen. A dealer deciding what to bid does not
 * know what a grain is, that "replay" means a back-test, or that P(rising) is a
 * probability rather than a percentage of something.
 *
 * Keeping the translation in one file rather than inline has a practical
 * reason: the same approach appears in a dropdown, a leaderboard row, a chart
 * label and a sentence, and three of the four used to spell it differently.
 *
 * Every value here is an English dictionary key: callers pass it through t()
 * (or use the helpers at the bottom, which do). The registry (/api/models) is the
 * source of truth for a method's name and one-liner in both languages; these maps
 * are the fallback for chart labels and for the screens that have no registry yet.
 * Owner: WP5 (Market and Track record), Georgian in i18n/ka/market.ts.
 */

/* i18n:keys */
/** Forecasting methods, named by what they do rather than by their statistics. */
export const METHOD: Record<string, string> = {
  // These two are genuinely different methods and must not share a name — the
  // dropdown listed "Best model (blend)" twice and gave no way to tell which
  // was which.
  mixture: 'Blend, weighted',
  mixture_equal: 'Blend, equal parts',
  negbin_glm: 'Trend + season',
  seasonal_naive: 'Same month last year',
  last_value: 'Repeat last month',
  trailing_mean_3: 'Average of last 3 months',
  trailing_mean_6: 'Average of last 6 months',
  hazard: 'By time on the lot',
  gbm: 'Machine learning (trees)',
  nn_nhits: 'Neural network (N-HiTS)',
  nn_nbeats: 'Neural network (N-BEATS)',
  nn_patchtst: 'Neural network (PatchTST)',
  nn_tft: 'Neural network (TFT)',
  nn_lstm: 'Neural network (LSTM)',
  fm_chronos: 'Pretrained AI (Chronos)',
  fm_timesfm: 'Pretrained AI (TimesFM)',
  local_llm: 'Local language model',
  claude: 'Outside AI service (language model)',
};

/** One line on what each method actually does, for a tip or a caption. */
export const METHOD_HINT: Record<string, string> = {
  mixture: 'Combines "trend + season" and "same month last year", leaning on whichever has been more reliable lately.',
  mixture_equal: 'Combines "trend + season" and "same month last year" in equal measure. This is currently the most accurate method here.',
  negbin_glm: 'Fits the long-run trend and the time of year, allowing for how many cars are on the lot.',
  seasonal_naive: 'Assumes this month will look like the same month a year ago.',
  last_value: 'Assumes next month looks like last month. The bar everything else must beat.',
  trailing_mean_3: 'Averages the last three months.',
  trailing_mean_6: 'Averages the last six months.',
  hazard: 'Models how likely each car is to sell based on how long it has been listed.',
  gbm: 'A tree-based model that learns patterns across every car type at once.',
};

/**
 * Shorter forms, for chart labels where there is room for two words and no more.
 * Still plain language — just fewer of it.
 */
export const METHOD_SHORT: Record<string, string> = {
  mixture: 'blend (weighted)',
  mixture_equal: 'blend',
  negbin_glm: 'trend + season',
  seasonal_naive: 'last year',
  last_value: 'last month',
  trailing_mean_3: '3-mo average',
  trailing_mean_6: '6-mo average',
  hazard: 'time on lot',
  gbm: 'machine learning',
};

/** What level the forecast is made at. "grain" is our word. */
export const LEVEL: Record<string, string> = {
  market: 'Whole market',
  segment: 'By body type',
  unit: 'By model',
};

/**
 * The scoring columns, in words, for table headers and tips (spec 8.4: CRPS is
 * "overall error", MASE is "against repeating last month", MAPE/WAPE is "typical
 * miss", Brier is "how good the up-or-down calls were"). The raw names live only
 * in the technical fold.
 */
export const SCORE: Record<string, { label: string; hint: string }> = {
  crps: { label: 'Overall error',
          hint: 'How far the whole forecast sat from what happened, in cars a month. Lower is better. It rewards being right and being honestly unsure at the same time.' },
  mase: { label: 'Against repeating last month',
          hint: 'Its error as a multiple of the error of simply repeating last month. Below 1.0x is better than that; above 1.0x is worse.' },
  wape: { label: 'Typical miss',
          hint: 'How far off it typically was, as a share of the cars that actually sold. Lower is better.' },
  brier: { label: 'Up-or-down calls',
           hint: 'How good its chances that sales rise turned out to be. A coin toss scores 0.25; lower is better.' },
  dir: { label: 'Direction right',
         hint: 'How often it called rising or falling correctly. Higher is better.' },
  cov80: { label: '8 in 10 caught',
           hint: 'How many real months landed inside its 8-in-10 range. Close to 80 in 100 is right; far below means the range is too narrow.' },
};
/* i18n:end */

/** Where the supply figure comes from (old wording; the record page uses its own). */
export const SUPPLY: Record<string, string> = {
  actual: 'Known — we already know how many arrived',
  forecast: 'Estimated — we predict arrivals too',
};

export const methodName = (k: string) => METHOD[k] ?? k.replace(/_/g, ' ');
export const methodShort = (k: string) => METHOD_SHORT[k] ?? methodName(k);
export const levelName = (k: string) => LEVEL[k] ?? k;

/**
 * The body-type bucket, as something a reader recognises.
 *
 * `(unsegmented)` is a real bucket carrying 18% of sales — the models our
 * generation map does not assign a body to — but it is our word for our own
 * gap, and it appeared verbatim in a dropdown labelled "body type" where it is
 * not one. Naming it for what it is keeps the bucket visible without asking the
 * reader to decode an internal placeholder.
 */
export const segmentName = (k: string) =>
  k === '(unsegmented)' ? 'Everything else' : k;

/** The translated label helpers: every caller gets the same words. */
export function scoreLabel(k: string, t: (s: string) => string): string {
  return SCORE[k] ? t(SCORE[k].label) : k;
}
export function scoreHint(k: string, t: (s: string) => string): string {
  return SCORE[k] ? t(SCORE[k].hint) : '';
}
export function segmentLabel(k: string, t: (s: string) => string): string {
  return t(segmentName(k));
}

/**
 * Axis-width month label from an ISO month ("2025-01-01" -> "Jan '25" / "იან '25").
 * ui/scale.ts `mon` asks the runtime for the month name, which answers in English on a
 * Georgian page; this goes through the supplied month names instead.
 */
export function monthLabel(iso: string, lang: Lang): string {
  const d = parseDay(iso);
  return d ? monthShort(d, lang) : iso;
}

/**
 * A probability, as a sentence rather than a symbol.
 *
 * "P(rising) 8%" asks the reader to know both what P() means and what the
 * event is. "8 chances in 100 that sales rise" does not.
 */
export function chanceRising(p: number): { key: string; vars: { n: number } } {
  const pct = Math.round(p * 100);
  const key = pct >= 65 ? '{n} chances in 100 that sales rise — likely'
            : pct <= 35 ? '{n} chances in 100 that sales rise — unlikely'
            : '{n} chances in 100 that sales rise — too close to call';
  // Returns the key and its numbers rather than a finished sentence, because a
  // sentence assembled here is a sentence no dictionary can match.
  return { key, vars: { n: pct } };
}

/**
 * "2,273 car-months" is a unit of exposure nobody outside this project uses.
 * What the reader wants is how much evidence sits behind the number.
 * The count is written with separators by hand (shared/fmt), never toLocaleString.
 */
export function evidence(n: number): { key: string; vars: { n: string } } {
  return { key: 'Based on {n} months of real listings for this car.',
           vars: { n: count(n) } };
}
