import type { Confidence, Level, ReasonCode } from './types';

/**
 * Confidence: one function, a printed rule (spec section 5.6).
 *
 * Every figure on screen carries one of four words, and every badge prints the rule that
 * produced it, so a reader can check the word against the numbers instead of trusting it.
 *
 *   Solid          ●●●  tested (n >= SOLID_MIN_TESTS at this level) AND 8-in-10 coverage in
 *                       [COVERAGE_LOW, COVERAGE_HIGH] AND typical miss <= SOLID_MAX_MISS
 *                       AND no rough reason AND priced from this model's own data
 *   Rough          ●●○  tested, but short of Solid on any of those
 *   Guess          ●○○  extrapolated, basis broader than the model, or car not in our list
 *   Not tested yet ○○○  provisional test, typical miss > UNTESTED_MISS, or no results
 *   Combined numbers (bid, profit) take the WEAKEST level of their inputs.
 *
 * CALIBRATED BY WP12 on 2026-10-20 (decision D2), on the host, from:
 *   - the vinprice leaderboards and per-sale cells of central snapshot 2026-10-19T00-56Z
 *     (results/leaderboard_{resale,new,auction_provisional}.json, cells_resale.parquet);
 *   - the volume outcomes of derived snapshot 2026-10-11T09-07Z
 *     (backtest/outcomes_{market,segment,unit_ai,unit_full}[_supplyfc].json: 9 leaderboards,
 *     their 8-in-10 coverage and their out-of-sample range-rescaling test);
 *   - the price-formula grid (backtest/price_grid.json, 229 cells, 6 origins).
 * Each constant's docstring gives the computed figures behind its value. The rule text the
 * badges print is filled from these constants (ruleVars), so the printed rule always matches.
 * The four values still need the user's sign-off (spec section 12, D2).
 *
 * Checked against the live answers (2026-10-20, host via :8099, repair $1,500):
 *   resale.blend   tested 59,271, typical miss 13% (mean; median 10%), caught 77%  -> Solid
 *                  ... except a model with fewer than SOLID_MIN_TESTS company sales  -> Rough
 *                  (2019 Bolt EV: 3 sales)
 *   bid            weakest of resale and landed cost (7,575 shipments for the Camry) -> Solid
 *                  for the Camry, Rough for the Bolt (its resale is Rough)
 *   new price      tested 1,167, typical miss 23% -> Rough; extrapolated -> Guess
 *   auction        provisional, typical miss 348%                        -> Not tested yet
 */

/**
 * Fewest test cases at this level for Solid. CALIBRATED: 50 (proposed 30).
 * - Sampling: a perfectly calibrated 80% range, scored on n cases, shows a caught share
 *   inside [COVERAGE_LOW, COVERAGE_HIGH] with probability 0.75 at n=30, 0.84 at 40,
 *   0.89 at 50 and 0.93 at 80 (exact binomial). At 30 one honest range in four would be
 *   called mis-sized by chance alone; 50 is the smallest round n at which the band check
 *   is right about 9 times in 10.
 * - Data: resale champion (blend) per car model, by the model's distinct test sales:
 *   under 10 sales typically off 20.0% and its 8-in-10 range caught 67.5%; 10-29 sales
 *   off 13.4-15.5%, caught 75-77%; 30-59 sales off 12.8-14.0%, caught 71-78%; 300+ off 11.6%,
 *   caught 79.8%. Below ~10 sales a model is clearly worse; above it the pooled figures are
 *   at the global level, so 50 is conservative for "few sales of this model" (buyView).
 * - Live effect on 2026-10-20: none of the five demo VINs changes level (their models have
 *   3, 290, 452, 647 and 1,846 company sales; every tested n shown is 142 or more).
 */
export const SOLID_MIN_TESTS = 50;

/**
 * Lowest 8-in-10 coverage for Solid. CALIBRATED: 72% (proposal kept).
 * - Across the 9 volume leaderboards, rescaling a method's ranges (tuned on past months
 *   only) improved it out of sample ONLY for methods whose range caught 70.1% or less
 *   (negbin_glm 70.1% and 44.4%, nn_tft 49.9%, nn_nhits 11.6%, nn_nbeats 8.5%); for no
 *   method catching 72% or more did rescaling help. So below 72% the range is measurably
 *   too narrow; above it, the data cannot tell it from a right-sized one.
 * - In width: a range that catches 72% would need to be 1.19 times as wide to catch 80%.
 * - Where the champions sit: resale blend 76.6%, new-price blend 82.4%, price formula
 *   78.6%, segment mixture 82.2%, unit gbm (AI) 69.7% (-> Rough).
 */
export const COVERAGE_LOW = 0.72;

/**
 * Highest 8-in-10 coverage for Solid. CALIBRATED: 88% (proposal kept).
 * - No too-wide method was improved by rescaling (market mixture 91.7%, unit gbm 92.1%,
 *   chronos 91.4%), so the data set no upper edge of their own. 88% is kept because it
 *   mirrors the lower edge in width: catching 88% means the range is 0.82 times as wide
 *   as it needs to be, the counterpart of 1.19 at 72%.
 * - Effect: the whole-market mixture (91.7%) and the unit-level chronos (91.4%) read Rough,
 *   because their ranges say less than they could.
 */
export const COVERAGE_HIGH = 0.88;

/**
 * Largest typical miss (mean absolute % error, or WAPE for volumes) for Solid.
 * CALIBRATED: 20% (proposal kept).
 * - Resale: every tested approach but two sits at 13.4-14.1% (knn 18.4%, raw median
 *   24.7%); per car model, models with under 10 test sales average 20.0% and every larger
 *   group 11.6-15.5%. 20% is the line between "priced from enough of this model" and not.
 * - New price: the champion is off 22.6% (-> Rough); the best calibrated alternative 19.7%.
 * - Volumes: market 12.3-12.8%, segment 16.8% (under it), single models 37-49% (over it).
 * - Money: at 20% a $9,000 car is off by $1,800, two thirds of the realised median gross
 *   margin (30.3% before repair, 2026-10-11): past that the middle figure alone cannot
 *   carry a decision.
 * NOTE: the registry cards' "typical miss" is the MEDIAN error (resale blend 10%), while
 * buyView feeds this check the MEAN (13%); see WP12 hand-off.
 */
export const SOLID_MAX_MISS = 0.2;

/**
 * Typical miss above which a figure counts as not tested at all. CALIBRATED: 100%
 * (proposal kept). Every auction approach sits at 238-848% (median error 76-182%); every
 * other champion is at 49% or less, and the nearest non-auction figure (unit-level gbm,
 * not a champion) is 97%. Any cut between 100% and 238% gives the same levels today;
 * 100% has the plain reading "typically off by more than the whole value".
 */
export const UNTESTED_MISS = 1.0;

/** Strength order, weakest first. */
export const LEVEL_ORDER: Level[] = ['untested', 'guess', 'rough', 'solid'];

/* i18n:keys */
export const LEVEL_WORD: Record<Level, string> = {
  solid: 'Solid', rough: 'Rough', guess: 'Guess', untested: 'Not tested yet',
};

export const LEVEL_DOTS: Record<Level, string> = {
  solid: '●●●', rough: '●●○', guess: '●○○', untested: '○○○',
};

/** One phrase per reason code, in English with RULE_TEXT placeholders (render with tp(text, ruleVars())). */
export const REASON_TEXT: Record<ReasonCode, string> = {
  no_results: 'there are no test results for it yet',
  provisional_test: 'its test is not valid yet',
  miss_over_100: 'in testing it was typically off by more than the whole value',
  few_tests: 'it was tested on fewer than {n} cases',
  miss_over_solid: 'in testing it was typically off by more than {miss}',
  range_too_narrow: 'its 8-in-10 range caught too few real results: it is too narrow',
  range_too_wide: 'its 8-in-10 range is wider than it needs to be',
  rough_reason: 'it rests on a rough input',
  landed_placeholder: 'the cost of getting it here is a placeholder, not past shipments',
  no_time_to_sell: 'there is no time-to-sell estimate, so the cost of money is not charged',
  thin_signal: 'few cars a month sell at this level',
  not_beating_naive: 'it could not be told apart from repeating last month',
  extrapolated: 'it is estimated beyond the cars we have seen listed',
  broad_basis: 'it is priced from similar models, not this one',
  not_in_list: 'this car is not in our model list',
  weakest_part: 'it takes the weakest of its parts',
};

/**
 * The rule printed under each level. English with {placeholders}; the badge translates
 * the key and fills in the constants, so a recalibration changes the printed rule too.
 */
export const RULE_TEXT: Record<Level, string> = {
  solid: 'Solid: tested on at least {n} cases, its 8-in-10 range caught between {lo} and {hi} in 100, typically off by {miss} or less, nothing rough, and priced from this model’s own data.',
  rough: 'Rough: tested, but short of Solid on at least one of: at least {n} cases, an 8-in-10 range that caught between {lo} and {hi} in 100, typically off by {miss} or less, nothing rough.',
  guess: 'Guess: estimated beyond the cars we have seen listed, or from other models or a broader group, or the car is not in our model list.',
  untested: 'Not tested yet: no valid test, or in testing it was typically off by more than {untested}.',
};

export const COMBINED_RULE = 'A combined number takes the weakest level of its parts.';
/* i18n:end */

/** Values for RULE_TEXT placeholders. */
export function ruleVars(): Record<string, string | number> {
  return {
    n: SOLID_MIN_TESTS,
    lo: Math.round(COVERAGE_LOW * 100),
    hi: Math.round(COVERAGE_HIGH * 100),
    miss: `${Math.round(SOLID_MAX_MISS * 100)}%`,
    untested: `${Math.round(UNTESTED_MISS * 100)}%`,
  };
}

/** Everything the payloads already carry that bears on confidence. All optional. */
export interface ConfidenceInput {
  /** Test cases at this level (backtest n). */
  tested?: number | null;
  /** Typical miss as a share (0.13 = 13%). */
  typicalMiss?: number | null;
  /** Share of real results the 8-in-10 range caught. */
  coverage80?: number | null;
  /** The test is provisional (e.g. auction bids read while the sale was running). */
  provisional?: boolean | null;
  /** Scored results exist (/api/models has_results). false -> Not tested yet. */
  hasResults?: boolean | null;
  /** Price basis: 'model' is this model; 'series' / 'make' are broader. */
  basis?: string | null;
  extrapolated?: boolean | null;
  /** false when the car is not in our model list (no unit). */
  inModelList?: boolean | null;
  /** deal.rough or any list of rough reasons. */
  rough?: { code: string; text?: string }[] | null;
  /** Landed cost from the 22% placeholder rather than records. */
  landedPlaceholder?: boolean | null;
  /** The bid has no time-to-sell estimate (cost of money not charged). */
  noTimeToSell?: boolean | null;
  /** Volume signal tier. */
  signalTier?: 'strong' | 'thin' | 'insufficient' | null;
  /**
   * Volume: did the method beat "repeat last month" with separated intervals?
   * false -> Rough. null/undefined -> not considered.
   */
  beatsNaive?: boolean | null;
}

function add(reasons: ReasonCode[], r: ReasonCode) {
  if (!reasons.includes(r)) reasons.push(r);
}

/**
 * The level of one figure, its reasons, and its printed rule.
 * Reasons list every shortfall found, not only the one that set the level, so the sheet can
 * say everything that is wrong at once.
 */
export function confidence(x: ConfidenceInput): Confidence {
  const untested: ReasonCode[] = [];
  const guess: ReasonCode[] = [];
  const rough: ReasonCode[] = [];

  const noTest = x.hasResults === false || x.tested === 0
    || (x.tested == null && x.typicalMiss == null && x.coverage80 == null && x.hasResults !== true);
  if (noTest) add(untested, 'no_results');
  if (x.provisional) add(untested, 'provisional_test');
  if (x.typicalMiss != null && x.typicalMiss > UNTESTED_MISS) add(untested, 'miss_over_100');

  if (x.extrapolated) add(guess, 'extrapolated');
  if (x.basis && x.basis !== 'model') add(guess, 'broad_basis');
  if (x.inModelList === false) add(guess, 'not_in_list');

  if (x.tested != null && x.tested > 0 && x.tested < SOLID_MIN_TESTS) add(rough, 'few_tests');
  if (x.typicalMiss != null && x.typicalMiss > SOLID_MAX_MISS && x.typicalMiss <= UNTESTED_MISS) {
    add(rough, 'miss_over_solid');
  }
  if (x.coverage80 != null && x.coverage80 < COVERAGE_LOW) add(rough, 'range_too_narrow');
  if (x.coverage80 != null && x.coverage80 > COVERAGE_HIGH) add(rough, 'range_too_wide');
  if (x.rough && x.rough.length) add(rough, 'rough_reason');
  if (x.landedPlaceholder) add(rough, 'landed_placeholder');
  if (x.noTimeToSell) add(rough, 'no_time_to_sell');
  if (x.signalTier === 'thin' || x.signalTier === 'insufficient') add(rough, 'thin_signal');
  if (x.beatsNaive === false) add(rough, 'not_beating_naive');
  // Solid needs a test that was actually seen: tested count or coverage present.
  const sawTest = (x.tested != null && x.tested >= SOLID_MIN_TESTS) || x.hasResults === true;
  if (!sawTest && !noTest) add(rough, 'few_tests');

  let level: Level;
  if (untested.length) level = 'untested';
  else if (guess.length) level = 'guess';
  else if (rough.length) level = 'rough';
  else level = 'solid';
  return { level, reasons: [...untested, ...guess, ...rough], rule: RULE_TEXT[level] };
}

/** The weaker of two levels. */
export function weaker(a: Level, b: Level): Level {
  return LEVEL_ORDER.indexOf(a) <= LEVEL_ORDER.indexOf(b) ? a : b;
}

/** A combined number (bid, profit): the weakest of its parts, with all their reasons. */
export function combine(parts: Confidence[], extra: ReasonCode[] = []): Confidence {
  let level: Level = 'solid';
  const reasons: ReasonCode[] = [];
  for (const p of parts) {
    level = weaker(level, p.level);
    for (const r of p.reasons) add(reasons, r);
  }
  for (const r of extra) add(reasons, r);
  if (extra.some((r) => ['rough_reason', 'landed_placeholder', 'no_time_to_sell'].includes(r))) {
    level = weaker(level, 'rough');
  }
  if (parts.length > 1 && level !== 'solid') add(reasons, 'weakest_part');
  return { level, reasons, rule: RULE_TEXT[level] };
}

/** A fixed level with no reasons (e.g. a figure the caller already judged). */
export function fixed(level: Level, reasons: ReasonCode[] = []): Confidence {
  return { level, reasons, rule: RULE_TEXT[level] };
}

/**
 * Confidence for a registry card's live accuracy block (model sheets, method chips).
 * `null` accuracy is Not tested yet.
 */
export function fromAccuracy(acc: {
  tested?: number | null; typical_miss?: number | null; coverage_80?: number | null;
  provisional?: boolean | null;
} | null | undefined, hasResults?: boolean | null): Confidence {
  if (!acc) return confidence({ hasResults: false });
  return confidence({
    tested: acc.tested ?? null,
    typicalMiss: acc.typical_miss ?? null,
    coverage80: acc.coverage_80 ?? null,
    provisional: acc.provisional ?? null,
    hasResults: hasResults ?? true,
  });
}
