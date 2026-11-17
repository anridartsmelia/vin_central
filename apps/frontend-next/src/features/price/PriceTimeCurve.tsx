import type { PriceTime } from '../../api/client';
import { PriceTimePlot } from '../carmodel/charts';
import { DAYS_PER_MONTH, monthsNumber, pct, usd } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import ChartFrame from '../../kit/ui/ChartFrame';

/**
 * Time to sell against what you ask (legacy call site: UnitView).
 *
 * One line, because there is one trade-off. The marker on it is the model's own usual
 * asking price, so the reader sees where they are before they see what moving would cost:
 * the question is never "how long at $9,000", it is "how much longer if I hold out".
 *
 * Since stage B (WP4) this draws the redesign's chart (features/carmodel/charts.tsx): at
 * the container's real width, 12px text, time to sell in months (spec 8.2), a summary
 * sentence and "Read as a table". The model-mode sheet uses PriceTimeSheetBody.
 */
export default function PriceTimeCurve({ p }: { p: PriceTime }) {
  const x = useTx();
  const n = p.prices.length;
  const at1 = p.prices.findIndex((m) => Math.abs(m - 1) < 1e-9);
  const mo = (d: number | null) => (d == null ? null : d / DAYS_PER_MONTH);
  const a = at1 >= 0 ? mo(p.median_days[at1]) : null;
  const b = mo(p.median_days[n - 1]);
  return (
    <ChartFrame
      title={x.t('Months to sell at each asking price')}
      summary={a != null && b != null
        ? x.tp('At the usual ask of {ask} half of these cars sell within {a} months; asking {more} more stretches that to {b} months.', {
            ask: usd(p.reference_price), a: monthsNumber(a), b: monthsNumber(b), more: pct(p.prices[n - 1] - 1) })
        : x.t('Months to sell at each asking price.')}
      table={{
        cols: [
          { key: 'ask', label: x.t('Asking price'), numeric: true },
          { key: 'months', label: x.t('Half sell within'), numeric: true },
          { key: 'sold3', label: x.t('Sold within 3 months'), numeric: true },
        ],
        rows: p.asking_prices.map((ask, i) => ({
          ask: usd(ask),
          months: p.median_days[i] == null ? x.t('not available')
            : x.tp('{n} months', { n: monthsNumber(p.median_days[i]! / DAYS_PER_MONTH) }),
          sold3: x.tp('{n} in 100', { n: Math.round(p.p_sold_90d[i] * 100) }),
        })),
      }}>
      {(w) => <PriceTimePlot p={p} width={w} />}
    </ChartFrame>
  );
}
