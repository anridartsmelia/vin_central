/**
 * The price-by-VIN approaches, named by what they do, and the money / share formats.
 *
 * Since stage B (WP3) the names live in features/car/methods.ts, read from the registry
 * first (`useMethodName`), and the formats are shared/fmt's: one set of names and one way of
 * writing money for the Car answer, VIN Oracle and these older Price-by-VIN components.
 * Every name here is English and goes through t() where it is shown.
 */
import { pct as fmtPct, usd as fmtUsd } from '../../kit/fmt';

export { VP_METHOD, vpName } from '../car/methods';

/** The six families, as the AI tab names them, plus `external`. Not used for display by
 * the Car answer (registry families are the labels there, spec 11.3 WP9.4). */
export const VP_FAMILY: Record<string, string> = {
  baseline: 'simple rule', statistical: 'statistical', ml: 'machine learning',
  neural: 'neural network', foundation: 'pretrained AI', external: 'someone else’s estimate',
};

export const famLabel = (f: string) => VP_FAMILY[f] ?? f;

/** Whole dollars with a true minus (shared/fmt.usd); a missing figure is '—', never $0. */
export const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : fmtUsd(n));

/** A share as a percentage (shared/fmt.pct for whole numbers); a missing figure is '—'. */
export const pct = (x: number | null | undefined, digits = 0) =>
  x == null || !Number.isFinite(x) ? '—' : digits === 0 ? fmtPct(x) : `${(x * 100).toFixed(digits)}%`;
