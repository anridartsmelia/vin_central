import type { ReactNode } from 'react';
import type {
  VpChainMath, VpEngineMath, VpHedonicMath, VpHedonicTerm, VpStatAccuracy, VpStatFallback, VpStatMethod,
  VpSummaryMath, VpTimeToSellMath, VpMaxBidMath, VpDealMath,
} from '../../api/client';
import { MINUS, count, date as fmtDate, months as fmtMonths, pct, usd } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import type { T } from '../../kit/i18n';
import type { BuyView } from './buyView';
import { useMethodName } from './methods';
import type { StatInfo } from './priceMode';
import { statusText } from './words';
import './car.css';

/**
 * "Show the math" for statistical mode (part B of the 2026-10-26 request): every statistical figure
 * on the car page with the car's own values, from the server's `statistical.math` block (vinprice/
 * statistical.py). Nothing here computes a figure: it lays out the numbers the server used, in the
 * reader's language. Formulas are monospace and language-neutral (the server's FORMULAS, also on the
 * Learn page); the words around them are this file's, keyed in features/car/i18n/statistical.ka.ts.
 */

/** A signed percentage from a percent number: −0.89%, +6.56%. */
export function pp(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const r = Number(Math.abs(v).toFixed(digits));
  if (r === 0) return (0).toFixed(digits) + '%';
  return (v < 0 ? MINUS : '+') + r.toFixed(digits) + '%';
}
/** A multiplier: 0.9564 */
export const mult = (v: number | null | undefined, digits = 4): string =>
  (v == null || !Number.isFinite(v) ? '—' : v.toFixed(digits));
const money = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : usd(v));
const km = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : count(v));
const yearOf = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : String(Math.round(v)));
const day = (d: string | null | undefined, x: T) => (d ? fmtDate(d, x.lang) : '—');

/** Monospace formula lines (the server's, language-neutral). */
export function Formula({ lines }: { lines: string[] | null | undefined }) {
  const x = useTx();
  if (!lines || !lines.length) return null;
  return (
    <pre className="car-formula" aria-label={x.t('Formula')}><code>{lines.join('\n')}</code></pre>
  );
}

/** "made by <method> · <how it scored>" for one figure: what the car page prints under each row. */
export function methodLine(m: VpStatMethod | null | undefined, name: (a: string) => string, x: T): string | null {
  if (!m || !m.approach) return null;
  const who = m.role === 'fallback'
    ? x.tp('Made by: {method} (statistical fallback)', { method: name(m.approach) })
    : x.tp('Made by: {method}', { method: name(m.approach) });
  const acc = accuracyLine(m.accuracy, x);
  return acc ? `${who} · ${acc}` : who;
}

/** How a method scored, in one clause, with the date of the test. */
export function accuracyLine(a: VpStatAccuracy | null | undefined, x: T): string | null {
  if (!a) return null;
  if (a.source !== 'backtest') {
    return a.note ? x.t(ACC_NOTE[a.note] ?? 'not tested as a whole') : x.t('not tested as a whole');
  }
  if (a.mape == null && a.cov80 == null) return x.t('no test result for this method');
  const base = x.tp('typical miss {m}, 8 in 10 range caught {c} in 100, tested on {n} ({date})', {
    m: a.mape != null ? pct(a.mape) : '—', c: a.cov80 != null ? String(Math.round(a.cov80 * 100)) : '—',
    n: a.n != null ? count(a.n) : '—', date: day(a.computed_at, x),
  });
  return a.provisional ? `${base} · ${x.t('provisional test')}` : base;
}

/* The server's notes for figures with no backtest of their own, as dictionary keys. */
/* i18n:keys */
const ACC_NOTE: Record<string, string> = {
  'the time to sell has no separate backtest; the same hazard\'s monthly sales forecasts are scored on the track record':
    'no separate test; the same hazard method’s monthly sales forecasts are scored on the Track record',
  'arithmetic on the figures above; never tested against deals that really happened':
    'arithmetic on the figures above; not tested against deals that really happened',
  'simulated from the resale and auction figures; never tested against deals that really happened':
    'simulated from the resale and auction figures; not tested against deals that really happened',
};
/* i18n:end */

function Row({ k, v, note }: { k: string; v: ReactNode; note?: ReactNode }) {
  return (
    <tr>
      <th scope="row">{k}</th>
      <td className="num">{v}</td>
      {note !== undefined && <td className="car-math-note">{note}</td>}
    </tr>
  );
}

// ---- the price formula ------------------------------------------------------------------------

/** One run of the four steps (s1 -> s2 -> s3 -> range) with this car's numbers. */
export function ChainSteps({ m, saleDate, q25 }: { m: VpChainMath; saleDate?: string | null; q25?: number | null }) {
  const x = useTx();
  const f = m.fit;
  const more = m.s2.delta_km > 0;
  const older = m.s2.delta_year < 0;
  return (
    <ol className="car-math-steps">
      <li>
        <h4>{x.t('1. Fit on this model and generation')}</h4>
        {f.n > 0 && (
          <p>{x.tp('{unit}: {n} sales over {m} months, {a} to {b}.', {
            unit: m.unit, n: count(f.n), m: count(f.months), a: day(f.first, x), b: day(f.last, x) })}</p>
        )}
        <table className="car-math-table"><tbody>
          <Row k={x.t('b1, price change per 10,000 km')} v={pp(f.b1_pct)} />
          <Row k={x.t('b2, price change per model year')} v={pp(f.b2_pct)} />
          <Row k={x.t('Yearly price trend')} v={pp(f.dep_pct, 1)} />
          <Row k={x.t('Sigma, how far sales scatter around the fit')} v={pp(f.sigma_pct, 1).replace('+', '')} />
        </tbody></table>
      </li>
      <li>
        <h4>{x.t('2. Base: the typical car of the last 6 months (s1)')}</h4>
        <p>{x.tp('{n} sales from {a} to {b}. The typical car has {km} km and is a {y}.', {
          n: count(m.base.n ?? 0), a: day(m.base.from, x), b: day(m.base.to, x), km: km(m.base.mileage),
          y: yearOf(m.base.year) })}</p>
        <p>{x.t('Each sale is moved to the typical car with b1 and b2; s1 is the median of those prices.')}</p>
        <p className="car-math-result">s1 = {money(m.base.s1)}</p>
      </li>
      <li>
        <h4>{x.t('3. This car (s2)')}</h4>
        <table className="car-math-table"><tbody>
          <Row k={more ? x.tp('{d} km more than the typical car', { d: km(Math.abs(m.s2.delta_km)) })
                       : x.tp('{d} km less than the typical car', { d: km(Math.abs(m.s2.delta_km)) })}
               v={pp(m.s2.km_pct)} />
          <Row k={m.s2.delta_year === 0 ? x.t('Same model year as the typical car')
                   : older ? x.tp('{d} year(s) older than the typical car', { d: Math.abs(m.s2.delta_year).toFixed(1).replace(/\.0$/, '') })
                   : x.tp('{d} year(s) newer than the typical car', { d: Math.abs(m.s2.delta_year).toFixed(1).replace(/\.0$/, '') })}
               v={pp(m.s2.year_pct)} />
        </tbody></table>
        <p className="car-math-result">
          s2 = {money(m.base.s1)} × {mult(1 + m.s2.km_pct / 100)} × {mult(1 + m.s2.year_pct / 100)} = {money(m.s2.value_raw)}
        </p>
        {m.s2.floor_applied && (
          <p>{x.tp('That is below the formula’s floor, so it is raised to {v}.', { v: money(m.s2.floor) })}</p>
        )}
      </li>
      <li>
        <h4>{x.t('4. Time (s3)')}</h4>
        <p>{saleDate
          ? x.tp('To the expected sale date, {date}: {h} months of the yearly trend, {o} in all.', {
            date: day(saleDate, x), h: m.s3.h_months.toFixed(1), o: pp(m.s3.over_pct) })
          : x.tp('{h} months of the yearly trend, {o} in all.', { h: m.s3.h_months.toFixed(1), o: pp(m.s3.over_pct) })}</p>
        <p className="car-math-result">
          s3 = {money(m.s2.value)} × (1 {m.s3.dep_pct_year < 0 ? '−' : '+'} {Math.abs(m.s3.dep_pct_year / 100).toFixed(3)})^({m.s3.h_months.toFixed(2)}/12) = {money(m.s3.value)}
        </p>
      </li>
      <li>
        <h4>{x.t('Range')}</h4>
        <p className="car-math-result">
          {money(m.s3.value)} × e^(±0.67 × {(m.range.sigma_pct / 100).toFixed(3)}) = {money(m.range.lo)} … {money(m.range.hi)}
        </p>
        <p>{x.t('About the middle half of similar sales falls in this range.')}</p>
        {q25 != null && (
          <p>{x.tp('The low end the bid uses, the price 1 in 4 similar cars sold below: {v}.', { v: money(q25) })}</p>
        )}
      </li>
    </ol>
  );
}

export function EngineMath({ m, statuses }: { m: VpEngineMath; statuses?: BuyView['statuses'] }) {
  const x = useTx();
  return (
    <div className="car-math">
      <p>{x.t('The price formula of the price-engine package, for this car’s model and generation.')}</p>
      <ChainSteps m={m.sale} saleDate={m.sale_date} q25={m.q25} />
      <p className="car-math-result">
        {x.tp('At 6 months, the formula’s own horizon: {v} ({lo} … {hi}).', {
          v: money(m.reference_6m.s3.value), lo: money(m.reference_6m.range.lo), hi: money(m.reference_6m.range.hi) })}
      </p>
      <FlagList statuses={statuses} />
      <p className="car-muted">
        {x.t('The coefficients are shown rounded; the arithmetic uses them unrounded.')}{' '}
        {m.matches_figure ? x.t('This is the figure on the page.') : x.t('Check: this differs from the figure on the page by more than $1.')}
      </p>
    </div>
  );
}

function FlagList({ statuses }: { statuses?: BuyView['statuses'] }) {
  const x = useTx();
  if (!statuses) return null;
  return (
    <div className="car-math-flags">
      <h4>{x.t('Warnings from the price formula')}</h4>
      {statuses.length === 0 ? <p>{x.t('None for this car.')}</p> : (
        <ul>{statuses.map((s) => (
          <li key={s.code}>{s.blocking ? x.t('No number:') : x.t('Warning:')} {statusText(s, x)}</li>
        ))}</ul>
      )}
    </div>
  );
}

// ---- the price regression -----------------------------------------------------------------------

/* i18n:keys */
const TERM_LABEL: Record<string, string> = {
  age: 'Age at the sale date',
  mileage: 'Mileage',
  trend: 'Market trend',
  unit: 'Model and generation',
  make: 'Make',
  fuel: 'Fuel',
  drive: 'Drive',
  customs: 'Customs',
};
/* i18n:end */

function termValue(t: VpHedonicTerm, x: T): string {
  if (t.term === 'age') return x.tp('{y} years', { y: (t.years ?? 0).toFixed(1) });
  if (t.term === 'mileage') return t.imputed ? x.tp('{km} km (from its age)', { km: km(t.km) }) : x.tp('{km} km', { km: km(t.km) });
  if (t.term === 'trend') return x.tp('{m} months on', { m: (t.months ?? 0).toFixed(1) });
  if (t.kind === 'level' && t.seen === false) return x.tp('{v} (not seen in the sales)', { v: t.level ?? '—' });
  return t.level ?? '—';
}

/**
 * Why the price formula gives no number, composed here from the code and its counts (the server's
 * sentence is English; docs/ka-terms-binding.md R11: the client writes the reader's words).
 */
export function fallbackText(f: VpStatFallback | null | undefined, x: T): string {
  if (!f) return x.t('The price formula gives no number here.');
  const d = (f.detail ?? {}) as Record<string, unknown>;
  const n = (k: string) => (typeof d[k] === 'number' ? count(d[k] as number) : '—');
  if (f.code === 'thin_data') {
    return typeof d.sales === 'number'
      ? x.tp('Too few sales of this model and generation: {s} over {m} months, {b} in the last 6. The formula needs 80 over 12 months and 15 in the last 6.',
             { s: n('sales'), m: n('months'), b: n('base_rows') })
      : x.t('Too few sales of this model and generation for the formula.');
  }
  if (f.code === 'invalid_input') return x.t('The formula needs the year and the mileage; one of them is not known or outside the range it is fitted on.');
  if (f.code === 'map_needs_update') return x.t('This model and generation is not in the formula’s list.');
  return x.t('The price formula gives no number here.');
}

export function HedonicMath({ m, statuses, fallback }: {
  m: VpHedonicMath; statuses?: BuyView['statuses']; fallback?: VpStatFallback | null;
}) {
  const x = useTx();
  return (
    <div className="car-math">
      <p>
        {x.t('The price formula gives no number for this car, so the price regression prices it: the statistical fallback.')}
        {' '}{fallbackText(fallback ?? m.fallback, x)}
      </p>
      <Formula lines={[
        'log(price) = intercept + model + make + fuel + drive + customs + age terms + mileage terms + trend',
        'median = e^(log price + median forecast error at this horizon)',
      ]} />
      <table className="car-math-table">
        <thead><tr><th scope="col">{x.t('Term')}</th><th scope="col">{x.t('This car')}</th><th scope="col" className="num">{x.t('Effect on price')}</th></tr></thead>
        <tbody>
          <tr><th scope="row">{x.t('Base level of the equation')}</th><td>—</td><td className="num">{money(m.base_level)}</td></tr>
          {m.terms.map((t) => (
            <tr key={t.term}>
              <th scope="row">{x.t(TERM_LABEL[t.term] ?? t.term)}</th>
              <td>{termValue(t, x)}</td>
              <td className="num">{pp(t.pct, 1)}</td>
            </tr>
          ))}
          <tr><th scope="row">{x.t('All terms together')}</th><td>e^({m.log_sum.toFixed(4)})</td><td className="num">{money(m.exp_log_sum)}</td></tr>
          <tr><th scope="row">{x.tp('Correction by its own errors, {b} months ahead', { b: m.calibration.band_months })}</th>
              <td>e^({m.calibration.median_shift_log.toFixed(4)})</td>
              <td className="num">{pp((Math.exp(m.calibration.median_shift_log) - 1) * 100, 1)}</td></tr>
        </tbody>
      </table>
      <p className="car-math-result">{x.tp('Median at {date}: {v}. 8 in 10: {lo} … {hi}.', {
        date: day(m.date, x), v: money(m.median), lo: money(m.q10), hi: money(m.q90) })}</p>
      <p className="car-muted">{x.tp('Each effect multiplies the price: an effect of {e} means × {k}. Fitted on the last {n} months of sales.', {
        e: pp(-10, 0), k: '0.90', n: m.window_months })}</p>
      <FlagList statuses={statuses} />
      <p className="car-muted">{m.matches_figure ? x.t('This is the figure on the page.') : x.t('Check: this differs from the figure on the page by more than $1.')}</p>
    </div>
  );
}

// ---- new price and auction price -------------------------------------------------------------------

/* i18n:keys */
const INPUT_LABEL: Record<string, string> = {
  make: 'Make', model: 'Model', year: 'Model year', mileage_km: 'Mileage', odometer_miles: 'Odometer, miles',
  fuel: 'Fuel', drive: 'Drive', body: 'Body type', transmission: 'Gearbox', engine_l: 'Engine, litres',
  displacement: 'Engine, litres', damage: 'Damage', damage_primary: 'Damage', title: 'Title',
  est_retail_usd: 'Copart’s retail estimate', source: 'Auction', seller: 'Seller', customs: 'Customs',
};
const INPUT_VALUE: Record<string, string> = { private: 'private seller', cleared: 'cleared' };
/* i18n:end */

export function SummaryMath({ m }: { m: VpSummaryMath }) {
  const x = useTx();
  const r80 = m.ranges?.['80'];
  const inputs = Object.entries(m.inputs ?? {}).filter(([, v]) => v !== null && v !== '' && v !== undefined);
  return (
    <div className="car-math">
      <Formula lines={m.formula} />
      {inputs.length > 0 && (
        <table className="car-math-table"><tbody>
          {inputs.map(([k, v]) => (
            <Row key={k} k={x.t(INPUT_LABEL[k] ?? k)}
                 v={typeof v === 'number' ? (k === 'est_retail_usd' ? usd(v) : k === 'year' ? String(v) : count(v))
                   : x.t(INPUT_VALUE[String(v)] ?? String(v))} />
          ))}
        </tbody></table>
      )}
      <p className="car-math-result">{r80
        ? x.tp('Median {v}. 8 in 10: {lo} … {hi}.', { v: money(m.median), lo: money(r80[0]), hi: money(r80[1]) })
        : x.tp('Median {v}.', { v: money(m.median) })}</p>
    </div>
  );
}

// ---- time to sell ------------------------------------------------------------------------------------

export function TimeToSellMath({ m }: { m: VpTimeToSellMath }) {
  const x = useTx();
  if (!m.ok) return <p>{x.t('No time-to-sell estimate for this model: no sale of it in the last 24 months.')}</p>;
  const hs = m.h_sold ?? [], hw = m.h_withdrawn ?? [], ps = m.p_sold_by ?? [];
  const sl = m.slope;
  return (
    <div className="car-math">
      <p>{x.tp('{unit}: {n} listing-months from {a} to {b}; {s} sold and {w} taken down without selling.', {
        unit: m.unit, n: count(m.spell_months ?? 0), a: day(m.window?.from, x), b: day(m.window?.to, x),
        s: count(m.sold ?? 0), w: count(m.withdrawn ?? 0) })}</p>
      <div className="dl-table-wrap">
        <table className="car-math-table">
          <thead><tr>
            <th scope="col">{x.t('Month on the lot')}</th>
            <th scope="col" className="num">{x.t('Chance it sells that month')}</th>
            <th scope="col" className="num">{x.t('Chance it is taken down')}</th>
            <th scope="col" className="num">{x.t('Sold by then')}</th>
          </tr></thead>
          <tbody>{hs.map((h, i) => (
            <tr key={i}>
              <th scope="row">{i + 1}</th>
              <td className="num">{pct(h)}</td>
              <td className="num">{hw[i] != null ? pct(hw[i]) : '—'}</td>
              <td className="num">{ps[i] != null ? pct(ps[i]) : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="car-math-result">{x.tp('Never sells: {p}. Months to sell, for the cars that sell: {m}.', {
        p: m.p_never_sells != null ? pct(m.p_never_sells) : '—',
        m: m.value != null ? fmtMonths(m.value, x.tp) : '—' })}</p>
      {sl && sl.beta != null && sl.cut_10_pct && (
        <p>{x.tp('What asking more costs: from {n} cars relisted at a different price, the log-odds of selling move by {b} per unit of log price (standard error {se}). Cutting the asking price by 10% moves the chance of selling from {a} to {c}. Not used in the bid.', {
          n: count(sl.n_cars ?? sl.n_changes ?? 0), b: sl.beta.toFixed(2).replace('-', MINUS), se: (sl.se ?? 0).toFixed(2),
          a: pct(sl.cut_10_pct.from), c: pct(sl.cut_10_pct.to) })}</p>
      )}
    </div>
  );
}

// ---- the bid and the deal --------------------------------------------------------------------------

/* i18n:keys */
const BID_LINE: Record<string, string> = {
  resale_central: 'Resale when it sells',
  landed_cost: 'Cost of getting it here',
  repair: 'Repairs (your estimate)',
  repair_contingency: 'Repair contingency',
  carrying_cost: 'Cost of money while it sells',
  margin: 'Your profit',
  risk_buffer: 'Safety cushion',
  max_bid: 'Bid up to',
};
/* i18n:end */

export function MaxBidMath({ v }: { v: BuyView }) {
  return <MaxBidLines m={v.stat?.math.max_bid} />;
}

/** The bid's working from the math block alone (the full report keeps it without a BuyView). */
export function MaxBidLines({ m }: { m: VpMaxBidMath | null | undefined }) {
  const x = useTx();
  if (!m) return <p>{x.t('No bid could be formed: there is no statistical resale for this car.')}</p>;
  return (
    <div className="car-math">
      <Formula lines={m.formula} />
      <table className="car-math-table"><tbody>
        {m.lines.map((l) => (
          <tr key={l.line} className={l.sign === '=' ? 'car-math-total' : undefined}>
            <th scope="row">{l.sign === '+' ? '' : l.sign === '=' ? '= ' : '− '}{x.t(BID_LINE[l.line] ?? l.line)}</th>
            <td className="num">{l.value == null ? (l.line === 'repair' ? x.t('not entered') : '—') : money(l.value)}</td>
          </tr>
        ))}
      </tbody></table>
      <p className="car-muted">{x.tp('Your profit is {m} of the resale; the safety cushion is {k} of the gap between the resale and its low end ({lo}).', {
        m: m.margin_pct != null ? pct(m.margin_pct) : '—', k: m.risk_factor != null ? pct(m.risk_factor) : '—',
        lo: money(m.resale_low) })}</p>
      {m.before_repair != null && (
        <p>{x.tp('Before repairs (the contingency already off): {v}.', { v: money(m.before_repair) })}</p>
      )}
    </div>
  );
}

export function DealMath({ v }: { v: BuyView }) {
  return <DealLines m={v.stat?.math.deal} />;
}

/** The profit's working from the math block alone (the full report keeps it without a BuyView). */
export function DealLines({ m }: { m: VpDealMath | null | undefined }) {
  const x = useTx();
  if (!m) return <p>{x.t('No profit figure: the statistical resale or auction price is missing.')}</p>;
  return (
    <div className="car-math">
      <Formula lines={m.formula} />
      <table className="car-math-table"><tbody>
        <Row k={x.t('Resale when it sells')} v={money(m.resale)} />
        <Row k={x.t('Auction price')} v={money(m.auction)} />
        <Row k={x.t('Cost of getting it here')} v={money(m.landed)} />
        <Row k={x.t('Repairs (your estimate)')} v={m.repair == null ? x.t('not entered') : money(m.repair)} />
        <Row k={x.t('Repair contingency')} v={money(m.contingency)} />
      </tbody></table>
      <p className="car-math-result">{x.tp('Typical profit {v}; 8 in 10: {lo} … {hi}; from {n} simulated sales.', {
        v: money(m.typical), lo: money(m.q10), hi: money(m.q90), n: count(m.draws ?? 0) })}</p>
    </div>
  );
}

// ---- the whole sheet --------------------------------------------------------------------------------

/** "Show the math": every statistical figure on the page, its method, its accuracy and its working. */
export function StatMathSheet({ v }: { v: BuyView }) {
  const x = useTx();
  const name = useMethodName();
  const s = v.stat;
  if (!s) return <p>{x.t('Statistical mode is not on.')}</p>;
  const line = (figure: keyof StatInfo['methods'], target: string) => {
    const m = s.methods[figure];
    return methodLine(m, (a) => (target ? name(target, a) : a), x);
  };
  const r = s.math.resale;
  return (
    <div className="car-statmath">
      <p>{x.t('Statistical mode: every figure on this page comes from a formula fitted on the company’s past sales. No machine learning is used. Each section below shows how one figure was made, with this car’s numbers.')}</p>
      <p><a className="dl-link" href="#/learn/calc">{x.t('How the numbers are calculated')} ›</a></p>

      <section aria-labelledby="sm-resale">
        <h3 id="sm-resale" className="car-h3">{x.t('Resale when it sells')}</h3>
        <p className="car-stat-by">{line('resale', 'resale')}</p>
        {r && r.kind === 'engine' && <EngineMath m={r} statuses={v.statuses} />}
        {r && r.kind === 'hedonic' && <HedonicMath m={r} statuses={v.statuses}
                                                   fallback={s.methods.resale?.fallback ?? null} />}
        {!r && <p>{x.t('Not enough data: the price formula refuses this car and the price regression has no model or make to go on.')}</p>}
        <AcceptanceNote a={s.methods.resale?.accuracy} />
      </section>

      <section aria-labelledby="sm-tts">
        <h3 id="sm-tts" className="car-h3">{x.t('Time to sell')}</h3>
        <p className="car-stat-by">{ttsLine(s, x)}</p>
        <Formula lines={s.methods.time_to_sell?.formula} />
        {s.math.time_to_sell ? <TimeToSellMath m={s.math.time_to_sell} /> : <p>{x.t('No time-to-sell estimate for this model.')}</p>}
      </section>

      <section aria-labelledby="sm-bid">
        <h3 id="sm-bid" className="car-h3">{x.t('How the bid is built')}</h3>
        <p className="car-stat-by">{accuracyLine(s.methods.max_bid?.accuracy, x)}</p>
        <MaxBidMath v={v} />
      </section>

      <section aria-labelledby="sm-deal">
        <h3 id="sm-deal" className="car-h3">{x.t('Profit at the expected auction price')}</h3>
        <p className="car-stat-by">{accuracyLine(s.methods.deal?.accuracy, x)}</p>
        <DealMath v={v} />
      </section>

      <section aria-labelledby="sm-new">
        <h3 id="sm-new" className="car-h3">{x.t('New price in Georgia')}</h3>
        <p className="car-stat-by">{line('new', 'new') ?? x.t('not available in statistical mode')}</p>
        {s.math.new ? <SummaryMath m={s.math.new} /> : null}
      </section>

      <section aria-labelledby="sm-auction">
        <h3 id="sm-auction" className="car-h3">{x.t('Auction price')}</h3>
        <p className="car-stat-by">{line('auction', 'auction') ?? x.t('not available in statistical mode')}</p>
        {s.math.auction ? <SummaryMath m={s.math.auction} /> : null}
      </section>
    </div>
  );
}

/** The time to sell's own line: the hazard method, and why it has no test of its own. */
export function ttsLine(s: StatInfo, x: T): string {
  const who = x.tp('Made by: {method}', { method: x.t('the hazard method (statistical)') });
  const acc = accuracyLine(s.methods.time_to_sell?.accuracy, x);
  return acc ? `${who} · ${acc}` : who;
}

/** The price formula's acceptance-test record beside the resale (2026-10-19). */
export function AcceptanceNote({ a }: { a: VpStatAccuracy | null | undefined }) {
  const x = useTx();
  const t = a?.acceptance;
  if (!t) return null;
  return (
    <p className="car-muted">{x.tp('On the price formula’s own acceptance tests ({date}): typical error {g} on {cells} model and generation cells, {r} inside the range, {b} big misses; per car {c} typical error on {cars} cars.', {
      date: day(t.date, x), g: pp(t.grid.typical_error_pct, 1).replace('+', ''), cells: count(t.grid.cells),
      r: pp(t.grid.in_range_pct, 1).replace('+', ''), b: pp(t.grid.big_miss_pct, 1).replace('+', ''),
      c: pp(t.per_car.typical_error_pct, 1).replace('+', ''), cars: count(t.per_car.cars) })}</p>
  );
}
