import { useMemo } from 'react';
import Num from '../../kit/explain/Num';
import { SheetSection } from '../../kit/explain/Sheet';
import Trail from '../../kit/explain/Trail';
import { count, DAYS_PER_MONTH, monthsNumber, pct, ratio, usd } from '../../kit/fmt';
import { useT, useTx } from '../../kit/i18n';
import { useApi } from '../../kit/useApi';
import ChartFrame from '../../kit/ui/ChartFrame';
import FailState, { Skeleton } from '../../kit/ui/FailState';
import Fold from '../../kit/ui/Fold';
import { WarnBox } from '../../kit/ui/WarnBox';
import { PriceTimePlot, SurvivalPlot } from './charts';
import { BUYING_PRESSURE, formulaTrail, formulaWarnings, monthsShort, PRESSURE_HIGH, pressureWord } from './numbers';
import { useCarModelSource } from './source';
import type { Duration, Gauge, PriceResult, PriceTime, Pressure, TimeToSellData } from './types';
import './carmodel.css';

/**
 * Sheet BODIES for the Car page (spec 4.4, 4.7, 11.3 WP4). FROZEN NAMES AND REQUIRED PROPS
 * (spec 11.4): TimeToSellSheetBody({ unit, months? }), PriceFormulaTrail({ unit, year, km }),
 * PressureSheetBody({ unit }), PriceTimeSheetBody({ unit, year, km }).
 *
 * Each also takes its data by props (optional). Whatever is not passed is fetched through
 * the CarModelSource in context (./source.tsx): Demand Lab's API by default. With
 * `<CarModelSourceProvider source={null}>` (VIN Oracle) nothing is fetched and a body shows
 * only what it was given, saying plainly what is missing.
 *
 * The Sheet frame comes from the caller: a number sheet's `figure` / `extra`, or a screen
 * sheet registered with useRegisterScreens.
 */

// ---- data hooks ----------------------------------------------------------------------------

/**
 * Time-to-sell data for one model, for a row and its sheet to show the SAME figure.
 * Pass what you already have; the rest is fetched (Demand Lab) or left out (no source).
 * `pricetime` needs year and km.
 */
export function useTimeToSell(unit: string, have: Omit<TimeToSellData, 'unit'> = {}): {
  data: TimeToSellData; loading: boolean; error: string | null; retry: () => void; available: boolean;
} {
  const src = useCarModelSource();
  const year = have.year ?? null;
  const km = have.km ?? null;
  const dur = useApi((s) => src!.duration(unit, s), [src, unit],
    { enabled: !!src && !!unit && have.duration === undefined });
  const gauge = useApi((s) => src!.gauge(unit, s), [src, unit],
    { enabled: !!src && !!unit && have.gauge === undefined });
  const pt = useApi((s) => src!.pricetime({ unit, year: year!, km: km! }, s), [src, unit, year, km],
    { enabled: !!src && !!unit && year != null && km != null && have.pricetime === undefined });
  const data = useMemo<TimeToSellData>(() => ({
    unit,
    months: have.months ?? null,
    duration: have.duration !== undefined ? have.duration : (dur.data ?? undefined),
    gauge: have.gauge !== undefined ? have.gauge : (gauge.data ?? undefined),
    pricetime: have.pricetime !== undefined ? have.pricetime : (pt.data ?? undefined),
    year, km,
  }), [unit, have.months, have.duration, have.gauge, have.pricetime, dur.data, gauge.data, pt.data, year, km]);
  return {
    data,
    loading: dur.loading,
    error: dur.error,
    retry: dur.retry,
    available: !!src || have.duration != null,
  };
}

// ---- time to sell --------------------------------------------------------------------------

/* i18n:keys */
const BANDS = [
  { cls: "cm-sw--sold", label: 'Sold', hint: 'found a buyer by this month' },
  { cls: "cm-sw--down", label: 'Taken down', hint: 'pulled from sale without selling' },
  { cls: "cm-sw--still", label: 'Still for sale', hint: 'no buyer yet: counted as not sold yet, not as a failure' },
];
/* i18n:end */

/** The survival chart in its frame: summary sentence, chart at container width, table. */
export function SurvivalFigure({ d }: { d: Duration }) {
  const x = useTx();
  const n = d.p_sold_by.length;
  const last = n - 1;
  const rows = d.p_sold_by.map((s, i) => ({
    month: String(i + 1),
    sold: pct(s), down: pct(d.p_withdrawn_by[i]), still: pct(d.p_still_listed[i]),
  }));
  return (
    <>
      <ChartFrame
        title={x.t('What becomes of 100 cars like this')}
        summary={x.tp('Of 100 cars like this put up for sale today, after {m} months about {sold} have sold, {down} were taken down and {still} are still for sale.', {
          m: n, sold: Math.round(d.p_sold_by[last] * 100), down: Math.round(d.p_withdrawn_by[last] * 100),
          still: Math.round(d.p_still_listed[last] * 100) })}
        table={{
          cols: [
            { key: 'month', label: x.t('Month') },
            { key: 'sold', label: x.t('Sold'), numeric: true },
            { key: 'down', label: x.t('Taken down'), numeric: true },
            { key: 'still', label: x.t('Still for sale'), numeric: true },
          ],
          rows,
        }}>
        {(w) => <SurvivalPlot d={d} width={w} />}
      </ChartFrame>
      <ul className="cm-legend">
        {BANDS.map((b) => (
          <li key={b.label}>
            <span className={`cm-sw ${b.cls}`} aria-hidden="true" />
            <span><b>{x.t(b.label)}</b>: {x.t(b.hint)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Time to sell, both modes (spec 4.7): the survival chart, "Asking more vs waiting" (needs
 * year and km) and "This model on the lot". The number, its confidence and the "how sure"
 * lines are the number sheet's (TIME_TO_SELL), which puts this body under "what it is".
 */
export function TimeToSellSheetBody(props: TimeToSellData) {
  const t = useT();
  const { data, loading, error, retry, available } = useTimeToSell(props.unit, props);
  const d = data.duration;
  return (
    <div className="cm-body">
      {d ? <SurvivalFigure d={d} />
        : loading ? <Skeleton lines={4} />
          : error ? <FailState what={t('how long cars like this take to sell')} onRetry={retry} error={error} />
            : !available ? <p className="cm-note">{t('The month-by-month curve is not available in this app.')}</p>
              : <p className="cm-note">{t('We have no listings of this model to draw the curve from.')}</p>}

      {data.year != null && data.km != null && (
        <SheetSection title={t('Asking more vs waiting')}>
          <PriceTimeSheetBody unit={props.unit} year={data.year} km={data.km} data={data.pricetime} />
        </SheetSection>
      )}

      {data.gauge && (
        <SheetSection title={t('This model on the lot')}>
          <GaugeFacts g={data.gauge} />
        </SheetSection>
      )}
    </div>
  );
}

/** The lot gauge as label-over-value facts. Days become months (spec 4.7). */
function GaugeFacts({ g }: { g: Gauge }) {
  const x = useTx();
  const m = (days: number) => x.tp('about {n} months', { n: monthsNumber(days / DAYS_PER_MONTH) });
  const facts: [string, string][] = [
    [x.t('This model, cars that sold'), g.unit_median_days != null ? m(g.unit_median_days)
      : x.tp('Not enough sales yet - {n} of the 30 we need', { n: count(g.unit_rows) })],
    [x.t('Every car on the market, cars that sold'), g.market_median_days != null ? m(g.market_median_days) : x.t('not available')],
    [x.t('Taken down without selling'), g.share_never_sold != null ? pct(g.share_never_sold) : x.t('not available')],
    [x.t('Of those still for sale at 3 months, share that still sell'),
      g.long_wait_sale_chance != null ? pct(g.long_wait_sale_chance) : x.t('not available')],
    [x.t('Typical discount off the asking price'), g.ask_vs_final_gap != null ? pct(g.ask_vs_final_gap) : x.t('not available')],
  ];
  return (
    <>
      <dl className="cm-facts">
        {facts.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <p className="cm-note">
        {x.t('The middle time on the lot of recent listings that sold: measured, not forecast. It is shorter than the time to sell above, which also counts the cars that are taken down or still waiting. Asking more does not raise the final price: it only makes the wait longer.')}
      </p>
    </>
  );
}

// ---- asking more vs waiting ----------------------------------------------------------------

/** Asking more vs waiting (the old PriceTimeCurve), for one car. */
export function PriceTimeSheetBody({ unit, year, km, data }: {
  unit: string; year: number; km: number; data?: PriceTime | null;
}) {
  const x = useTx();
  const src = useCarModelSource();
  const q = useApi((s) => src!.pricetime({ unit, year, km }, s), [src, unit, year, km],
    { enabled: !!src && data === undefined });
  const p = data !== undefined ? data : q.data;
  if (!p) {
    if (q.loading) return <Skeleton lines={3} />;
    if (q.error) return <FailState what={x.t('how asking more changes the wait')} onRetry={q.retry} error={q.error} />;
    return <p className="cm-note">{x.t('Not available for this car.')}</p>;
  }
  const at1 = p.prices.findIndex((m) => Math.abs(m - 1) < 1e-9);
  const at9 = p.prices.findIndex((m) => Math.abs(m - 0.9) < 1e-9);
  const lastI = p.prices.length - 1;
  const mo = (d: number | null) => (d == null ? null : d / DAYS_PER_MONTH);
  const a = at1 >= 0 ? mo(p.median_days[at1]) : null;
  const b = mo(p.median_days[lastI]);
  const rows = p.asking_prices.map((ask, i) => ({
    ask: usd(ask),
    months: p.median_days[i] == null ? x.t('not available') : monthsShort(p.median_days[i]! / DAYS_PER_MONTH, x),
    sold3: x.tp('{n} in 100', { n: Math.round(p.p_sold_90d[i] * 100) }),
  }));
  return (
    <div className="cm-body">
      {at1 >= 0 && at9 >= 0 && (
        <p>
          {x.tp('Cutting the ask by 10% lifts the chance of selling within 3 months from {a} in 100 to {b} in 100.', {
            a: Math.round(p.p_sold_90d[at1] * 100), b: Math.round(p.p_sold_90d[at9] * 100) })}
        </p>
      )}
      <ChartFrame
        title={x.t('Months to sell at each asking price')}
        summary={a != null && b != null
          ? x.tp('At the usual ask of {ask} half of these cars sell within {a} months; asking {more} more stretches that to {b} months.', {
              ask: usd(p.reference_price), a: monthsNumber(a), b: monthsNumber(b),
              more: pct(p.prices[lastI] - 1) })
          : x.t('Months to sell at each asking price.')}
        table={{
          cols: [
            { key: 'ask', label: x.t('Asking price'), numeric: true },
            { key: 'months', label: x.t('Half sell within'), numeric: true },
            { key: 'sold3', label: x.t('Sold within 3 months'), numeric: true },
          ],
          rows,
        }}>
        {(w) => <PriceTimePlot p={p} width={w} />}
      </ChartFrame>
      <p className="cm-note">
        {x.tp('Measured on {n} cars that were put up for sale again at a different price: the same car at two prices, so only the price moved.', {
          n: count(p.slope.n_cars) })}
      </p>
      <Fold title={x.t('Why this is not simply "dearer cars sell slower"')}>
        <p>
          {x.t('Comparing dear cars with cheap ones would measure the cars, not the price. A car listed above its model’s usual price is usually a better car, and the buyer can see that. Done that way the numbers come out backwards, saying that asking more sells faster.')}
        </p>
        <p>
          {x.t('It is still not an experiment. Someone who cuts a price may differ from someone who does not, in ways we cannot see. It is the best this data allows, and the direction is at least the right way round.')}
        </p>
      </Fold>
    </div>
  );
}

// ---- how the price formula built it --------------------------------------------------------

/** "How the price formula built it" (the old ChainPanel) for one car. */
export function PriceFormulaTrail({ unit, year, km, data }: {
  unit: string; year: number; km: number; data?: PriceResult | null;
}) {
  const x = useTx();
  const src = useCarModelSource();
  const q = useApi((s) => src!.price({ unit, year, km }, s), [src, unit, year, km],
    { enabled: !!src && data === undefined });
  const price = data !== undefined ? data : q.data;
  if (!price) {
    if (q.loading) return <Skeleton lines={5} />;
    if (q.error) return <FailState what={x.t('the price formula’s working')} onRetry={q.retry} error={q.error} />;
    return <p className="cm-note">{x.t('Not available for this car.')}</p>;
  }
  if (price.issued === false || !price.chain) {
    return <WarnBox title={x.t('No price for this car')}><p>{price.reason ?? price.chain?.blocked_reason ?? ''}</p></WarnBox>;
  }
  const d = { unit, year, km, price, card: null };
  const warnings = formulaWarnings(d, x);
  return (
    <div className="cm-body">
      <p>
        {x.tp('We start from what cars like this actually sold for, then apply {n} adjustments in turn. Each line says what it changed and why, so you can disagree with any single step.', {
          n: price.chain.components.length })}
      </p>
      <Trail steps={formulaTrail(d, x)} />
      {warnings.length > 0 && <WarnBox><ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></WarnBox>}
      <Fold title={x.t('Why two of the adjustments currently change nothing')}>
        <p>
          {x.t('Market pressure is the only forward-looking signal about supply — a '
             + 'surge in purchases shows up as a glut of listings about five months '
             + 'later. It raises a flag and changes no price, because the weight stays '
             + 'zero until roughly fifteen high-pressure episodes exist to test it '
             + 'against. Shipping it as a flag now is what lets that evidence build.')}
        </p>
        <p>
          {x.t('External events widen the range on one side and leave the centre alone. '
             + 'We know an event happened and which direction it pushes; we do not know '
             + 'the size. Widening says that. Moving the centre would be inventing a '
             + 'magnitude.')}
        </p>
      </Fold>
    </div>
  );
}

// ---- buying pressure -----------------------------------------------------------------------

/** Buying pressure for a model (the old pressure card). */
export function PressureSheetBody({ unit, data }: { unit: string; data?: Pressure | null }) {
  const x = useTx();
  const src = useCarModelSource();
  const q = useApi((s) => src!.pressure(unit, s), [src, unit], { enabled: !!src && data === undefined });
  const p = data !== undefined ? data : q.data;
  const spec = useMemo(() => (p ? { unit, pressure: p } : null), [unit, p]);
  if (!p || !spec) {
    if (q.loading) return <Skeleton lines={3} />;
    if (q.error) return <FailState what={x.t('buying pressure')} onRetry={q.retry} error={q.error} />;
    return <p className="cm-note">{x.t('Not available for this car.')}</p>;
  }
  return (
    <div className="cm-body">
      <p className="cm-lede">
        <Num value={p.pressure_share} fmt="ratio" explain={BUYING_PRESSURE} data={spec} size="row"
             missing="no baseline" /> {x.t('its normal buying rate')} - {x.t(pressureWord(p.pressure_share))}
      </p>
      <dl className="cm-facts">
        <div><dt>{x.t('Bought in the last 6 months')}</dt><dd>{count(p.buy_6m)}</dd></div>
        <div><dt>{x.t('A normal 6 months would be')}</dt><dd>{count(p.buy_norm)}</dd></div>
        {p.pressure_share != null && (
          <div><dt>{x.t('High from')}</dt><dd>{ratio(PRESSURE_HIGH)}</dd></div>
        )}
      </dl>
      <p className="cm-note">
        {x.t('Cars bought now reach the market about five months later, so this is the earliest warning of a glut. It does not move the price yet.')}
      </p>
    </div>
  );
}
