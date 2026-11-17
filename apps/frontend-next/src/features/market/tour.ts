/**
 * The Market page's own tour, "Read a forecast" (spec 5.7: per-page tours, owned by the
 * page's package). Steps anchor to data-tour ids '<page>.<anchor>' (contract 11.4).
 * English keys; the page passes each through t() before handing them to <Tour>.
 * Never auto-plays: the page mounts it only when the reader presses the button.
 */
import type { TourStep } from '../../kit/explain/Tour';

/* i18n:keys */
const STEPS: Record<string, { title: string; body: string }> = {
  'market.for': {
    title: 'Pick what to forecast',
    body: 'The whole market, or one body type. Only the levels we actually forecast are offered.',
  },
  'market.verdict': {
    title: 'The answer first',
    body: 'Which way sales are heading over the next four months, how sure we are, and about how many cars a month. Tap any number to see how it was made.',
  },
  'market.chance': {
    title: 'A chance, not a promise',
    body: 'Out of every simulated future, how many in 100 see sales climb. Between 35 and 65 we call it too close to call.',
  },
  'market.chart': {
    title: 'The chart behind it',
    body: 'Solid is what sold. Dashed is the most likely path from today, inside the band where 8 in 10 futures land.',
  },
  'market.types': {
    title: 'Each body type',
    body: 'One line per body type. Tap one for its own forecast and the car models in it.',
  },
  'market.record': {
    title: 'Check the record',
    body: 'No test can check months that have not happened yet. This row shows how the same methods did on past months.',
  },
};
/* i18n:end */

export const MARKET_TOUR: TourStep[] = Object.entries(STEPS).map(([target, s]) => ({ target, ...s }));

/** The steps whose target is on screen (the chance line is withheld on a coin-toss record). */
export function presentSteps(steps: TourStep[]): TourStep[] {
  if (typeof document === 'undefined') return steps;
  return steps.filter((s) => document.querySelector(`[data-tour="${s.target}"]`));
}
