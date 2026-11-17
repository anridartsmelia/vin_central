import type { Duration } from '../api/client';
import { SurvivalFigure } from '../features/carmodel/sheets';

/**
 * What happens to a car listed today, month by month (legacy call sites: UnitView,
 * DecideCard).
 *
 * Stacked because the three outcomes are exhaustive (sold, taken down, still for sale) and
 * the reader's question is which share they are in. The grey band is the chance the car
 * never sells, which a median days-on-market figure hides completely.
 *
 * Since stage B (WP4) this draws the redesign's chart: at the container's real width, text
 * 12px at every width (the old fixed 520-wide viewBox shrank 9px labels to about 6px at
 * 375px), labels at the band ends, a summary sentence and "Read as a table".
 */
export default function SurvivalChart({ d }: { d: Duration }) {
  return <SurvivalFigure d={d} />;
}
