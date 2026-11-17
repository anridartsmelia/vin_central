import type { TourStep } from '../../kit/explain/Tour';
import type { Translate } from '../../kit/i18n';

/**
 * The Signals page tour, "Leads, not facts" (spec 5.7: per-page tours, each page's package
 * owns its steps). Targets are data-tour ids on SignalsPage ('<page>.<anchor>', spec 11.4).
 *
 * Start it with `#/signals?tour=1` (the page's own "Show me around this page" link sets
 * that; the shell's settings menu can do the same). It never auto-plays.
 */
export const SIGNALS_TOUR_ID = 'signals';

/** data-tour ids, in step order. */
export const SIGNALS_TOUR_TARGETS = ['signals.premise', 'signals.setting', 'signals.list', 'signals.more'];

/* i18n:keys */
const TEXT: [string, string][] = [
  ['Read this first',
   'This card says how far the list can be trusted. Read it before the rows: today the idea behind the list is not shown in our own data.'],
  ['How careful',
   'Choose how many leads you see against how many are luck. Strict shows fewer and misses some real ones; loose shows more, and more of them are noise.'],
  ['Worth a look',
   'At most five models that sold faster than cars of their price. Tap a row to see the counts behind it, how early the trend is, and whether it could be luck.'],
  ['More',
   'The closest calls that did not make the list, all nine ways of defining a new car, and whether the market as a whole has changed.'],
];
/* i18n:end */

/** The steps, translated (Tour expects its strings ready to show). */
export function signalsTour(t: Translate): TourStep[] {
  return SIGNALS_TOUR_TARGETS.map((target, i) => ({ target, title: t(TEXT[i][0]), body: t(TEXT[i][1]) }));
}
