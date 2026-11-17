import { useCardIndex } from '../../kit/explain/context';
import { pick } from '../../kit/explain/registry';
import { useTx } from '../../kit/i18n';

/**
 * The price-by-VIN methods, named by what they do (English, a dictionary key each).
 *
 * The registry (/api/models, card ids `<target>.<approach>`, e.g. `resale.blend`) is the
 * source of every method name on screen: `useMethodName` reads it first, in the reader's
 * language. This map is only the fallback for a card the registry does not list yet, and
 * for code that has no registry at hand. features/vinprice/names.ts re-exports it.
 */
/* i18n:keys */
export const VP_METHOD: Record<string, string> = {
  // resale
  blend: 'Blend of price formula, regression and trees',
  engine: 'Price formula',
  damped_drift: 'Price formula, damped trend',
  hedonic: 'Price regression',
  gbm: 'Machine learning (trees)',
  knn: 'Nearest comparable sales',
  raw_median: 'Median of recent sales',
  // new
  blend_hedonic_gbm: 'Blend of regression and trees',
  hedonic_ols: 'Price regression',
  gbm_quantile: 'Machine learning (trees)',
  gbm_quantile_calibrated: 'Machine learning (trees), recalibrated',
  knn_comparables: 'Nearest comparable listings',
  median_mmy: 'Median by make, model and year',
  myauto_predicted: 'myauto.ge’s own estimate',
  myauto_predicted_calibrated: 'myauto.ge’s estimate, recalibrated',
  // auction
  ratio_baseline: 'Share of Copart’s retail estimate',
  hedonic_retail: 'Price regression, with retail estimate',
  hedonic_noretail: 'Price regression, no retail estimate',
  gbm_retail: 'Machine learning (trees), with retail estimate',
  gbm_noretail: 'Machine learning (trees), no retail estimate',
  knn_retail: 'Nearest comparable lots, with retail estimate',
  knn_noretail: 'Nearest comparable lots, no retail estimate',
  // the training-computer tier
  nn_mlp: 'Neural network (MLP)',
  fm_chronos: 'Pretrained AI (Chronos)',
  fm_timesfm: 'Pretrained AI (TimesFM)',
};
/* i18n:end */

/** English fallback name of an approach id (never a raw id with underscores). */
export const vpName = (k: string) => VP_METHOD[k] ?? k.replace(/_/g, ' ');

/** The registry card id of a price-by-VIN approach. */
export const cardId = (target: string, approach: string) => `${target}.${approach}`;

/**
 * `name(target, approach)`: the registry name in the reader's language, or the fallback
 * map through t(). Plain text, for tables, chart labels and sentences; a tappable name is
 * a <MethodChip id={cardId(...)} />.
 */
export function useMethodName(): (target: string, approach: string) => string {
  const x = useTx();
  const index = useCardIndex();
  return (target, approach) => {
    const e = index?.find((c) => c.id === cardId(target, approach));
    return e ? pick(e.name, x.lang).text : x.t(vpName(approach));
  };
}
