import { useT } from '../lib/i18n';
export interface Flags {
  codes: string[];
  blocked: boolean;
  messages: Record<string, string>;
  detail: Record<string, unknown>;
}

//: The three that mean "no forecast", not "a forecast with a caveat".
const BLOCKING = new Set(['invalid_input', 'thin_data', 'map_needs_update']);

/* i18n:keys */
const NICE: Record<string, string> = {
  invalid_input: 'Check the details you entered',
  thin_data: 'Not enough sales of this car',
  map_needs_update: 'This model is not in our list yet',
  high_risk_fresh_generation: 'New generation — short history',
  extrapolation_warning: 'This car is unusual for its model',
  high_pressure: 'Heavy buying of this model lately',
  pressure_no_baseline: 'Too few past purchases to compare against',
  external_event_open: 'A rule change is in force',
  external_event_announced: 'A rule change has been announced',
  market_shift_alert: 'The market shifted recently',
};
/* i18n:end */

/**
 * Flags whose backend message says nothing the label has not already said.
 *
 * "A rule change is in force — An external event in force applies to this car."
 * is two sentences carrying one fact, and the reader has to finish both to
 * discover that. The substance for these lives in the chain's own row, where
 * each event is named with its date and direction. Listed explicitly rather
 * than guessed at by comparing words: a rename of either side would silently
 * switch a heuristic off, and the result would be this same duplication back
 * on screen with nobody watching for it.
 */
const GENERIC_MESSAGE = new Set([
  'external_event_open',
  'external_event_announced',
  'high_pressure',
  'pressure_no_baseline',
]);

/**
 * The engine's flag codes as words for a sentence (fefix1): "… no number for this car (Not enough sales of this car)"
 * instead of "(thin_data)". A code without words yet is not shown raw: it reads "another technical reason".
 */
export function flagWords(codes: readonly string[], t: (s: string) => string): string {
  const out = codes.filter((c) => NICE[c]).map((c) => t(NICE[c]));
  if (codes.some((c) => !NICE[c])) out.push(t('another technical reason'));
  return [...new Set(out)].join('; ');
}

const detailFor = (code: string, messages: Record<string, string>): string =>
  (GENERIC_MESSAGE.has(code) || !messages[code]) ? '' : messages[code];

/**
 * The engine's flag vocabulary, with the distinction that matters kept visible.
 *
 * Three codes suppress the forecast entirely and the rest accompany one.
 * Rendering them as one undifferentiated list of warnings would lose exactly
 * the thing the vocabulary exists to carry.
 */
export default function FlagList({ flags }: { flags?: Flags }) {
  const t = useT();
  if (!flags || !flags.codes.length) return null;
  const blocking = flags.codes.filter((c) => BLOCKING.has(c));
  const advisory = flags.codes.filter((c) => !BLOCKING.has(c));
  return (
    <div className="flags">
      {blocking.map((c) => (
        <div className="flag flag-block" key={c}>
          <b>{t(NICE[c] ?? c)}</b> — {t('we will not give a number for this one.')}
          {detailFor(c, flags.messages) && ` ${detailFor(c, flags.messages)}`}
        </div>
      ))}
      {advisory.map((c) => (
        <div className="flag flag-warn" key={c}>
          <b>{t(NICE[c] ?? c)}</b>
          {detailFor(c, flags.messages) && ` — ${detailFor(c, flags.messages)}`}
        </div>
      ))}
    </div>
  );
}
