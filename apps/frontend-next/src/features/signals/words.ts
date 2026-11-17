/**
 * The words the Signals page uses for the scan's codes (WP6, spec 4.14, 8.4).
 *
 * The scan answers in codes (`kind`, `setting`, `stage`, the q-value); the reader gets words.
 * Every string here is an English dictionary key: Georgian in i18n/ka/signals.ts, or the
 * legacy entry in lib/ka.ts where the English is unchanged from the old trends tab.
 */

/* i18n:keys */
/** What each kind of "new" means, in words a buyer uses. */
export const KIND: Record<string, { label: string; hint: string }> = {
  first_seen: {
    label: 'never carried before',
    hint: 'This market has not had this model at all until the past year.',
  },
  new_generation: {
    label: 'new shape of a familiar car',
    hint: 'We have carried this model for years, but not this body.',
  },
  returning: {
    label: 'back after a long absence',
    hint: 'Carried before, then nobody brought one for two years or more. Usually a price change made an old car worth importing again.',
  },
  established: {
    label: 'a regular',
    hint: 'Neither new nor returning — here as a comparison.',
  },
};

/** The three settings, as the choice a reader is actually making. */
export const SETTING_LABEL: Record<string, string> = {
  loose: 'Loose - more leads, more of them luck',
  balanced: 'Balanced',
  tight: 'Strict - fewer leads, some real ones missed',
};

/**
 * What choosing each setting costs, in the reader's terms. These say "expect N of these to
 * be nothing" rather than naming a threshold, because the threshold is not the decision
 * anyone is making: the decision is how much wasted attention a missed trend is worth.
 */
export const SETTING_HELP: Record<string, string> = {
  loose: 'A watchlist. Each model is judged on its own, so with this many models checked, a few will look unusual every month purely by chance — the number below says how many. Use it to decide what to watch, not what to buy.',
  balanced: 'The bar is raised to account for how many models were checked, so a model has to stand out from the whole month, not just from its own price group. About one in ten of what survives is still noise.',
  tight: 'Only what would survive being wrong about nineteen times out of twenty, and only models with real sales behind them. Real trends will be missed at this setting — that is what it is for.',
};

/** The three stages a trend is visible in, earliest and weakest first. */
export const STAGE: { n: number; label: string; hint: string }[] = [
  { n: 1, label: 'Being bought', hint: 'Purchases are running high. The cars are still on a ship — about five months before they can sell here.' },
  { n: 2, label: 'Selling fast', hint: 'The ones that arrived are clearing quicker than cars of their price. Two to four months before it shows in volume.' },
  { n: 3, label: 'Volume growing', hint: 'There are simply more of them each month. By now anyone watching the numbers can see it.' },
];

/** "Could be luck" words (spec 8.4: FDR / q-value -> likely / possible / unlikely). */
export const LUCK_WORD = {
  likely: 'likely',
  possible: 'possible',
  unlikely: 'unlikely',
  unknown: 'not enough sales to say',
} as const;

/** The detector's state, per month, in words. */
export const STATE_WORD: Record<string, string> = {
  quiet: 'no alert',
  alert: 'alert',
  confirmed: 'confirmed',
};
/* i18n:end */

export const SETTINGS = ['loose', 'balanced', 'tight'] as const;
export type SettingId = typeof SETTINGS[number];
export const NEW_KINDS = ['first_seen', 'new_generation', 'returning'] as const;

/**
 * Upper edge of "could be luck: unlikely", on the q-value after the multiple-testing
 * correction. 0.05 is the strict setting's own bar: a model that clears it would survive
 * being wrong about one time in twenty, allowing for how many models were checked.
 */
export const LUCK_UNLIKELY = 0.05;

/**
 * Upper edge of "could be luck: possible". 0.25: above it, at least one in four models
 * this unusual would be noise, which is what "likely luck" means to a buyer. Between the
 * two edges sits the balanced setting's bar (0.10). Not calibrated: the flags have no
 * scored outcomes yet (track_record.flag_precision is null), so nothing can calibrate it.
 */
export const LUCK_POSSIBLE = 0.25;

export function luckWord(q: number | null | undefined): keyof typeof LUCK_WORD {
  if (q == null || !Number.isFinite(q)) return 'unknown';
  if (q <= LUCK_UNLIKELY) return 'unlikely';
  if (q <= LUCK_POSSIBLE) return 'possible';
  return 'likely';
}

/**
 * Benjamini-Hochberg adjusted p-values, order preserved: the client copy of
 * backend/demandlab/emerging.py `_bh`. The "could be luck" word always allows for how many
 * models were checked, so it is computed here when the chosen setting does not correct
 * (loose), where the scan's own q_speed is the raw p-value.
 */
export function bh(p: (number | null)[]): (number | null)[] {
  const idx = p.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
  const out: (number | null)[] = p.map(() => null);
  if (!idx.length) return out;
  const m = idx.length;
  const order = [...idx].sort((a, b) => (p[a] as number) - (p[b] as number));
  let prev = 1;
  for (let rank = m; rank >= 1; rank--) {
    const i = order[rank - 1];
    prev = Math.min(prev, ((p[i] as number) * m) / rank);
    out[i] = Math.min(prev, 1);
  }
  return out;
}

/** One decimal, for "about 1.2 by chance". */
export function oneDecimal(v: number): string {
  return (Math.round(v * 10) / 10).toFixed(1);
}

/**
 * The series' latest month when it contains the data date and the month is not over yet
 * (its counts are partial), else null. `asof` is /api/meta's data date.
 */
export function unfinishedMonth(s: { month: string[] }, asof: string | null): string | null {
  if (!asof || !s.month.length) return null;
  const last = s.month[s.month.length - 1];
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(asof);
  if (!m || last.slice(0, 7) !== asof.slice(0, 7)) return null;
  const daysIn = new Date(Number(m[1]), Number(m[2]), 0).getDate();
  return Number(m[3]) < daysIn ? last : null;
}

/** A kind's label and hint, translated. An unknown kind reads as "a regular". */
export function kindWords(kind: string, t: (s: string) => string): { label: string; hint: string } {
  const k = KIND[kind] ?? KIND.established;
  return { label: t(k.label), hint: t(k.hint) };
}
