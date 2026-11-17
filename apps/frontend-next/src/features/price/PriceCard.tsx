import { api } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import Card, { Failed, Loading } from '../../ui/Card';
import CarPicker from '../../ui/CarPicker';
import MethodNote from '../../ui/MethodNote';
import ChainPanel from './ChainPanel';
import ExplainPanel from '../explain/ExplainPanel';
import { useLang, useT, useTp } from '../../lib/i18n';
import { useCar } from '../../lib/car';
import RangeBar from '../../kit/ui/RangeBar';
import { usd } from '../../kit/fmt';

/**
 * The price target: what one car is worth in six months, and why.
 *
 * Shows the chain rather than only the answer, and the duration dial beside it
 * rather than folded into it — the engine is emphatic that raising the ask does
 * not raise the final price, it only extends the wait, so duration is a
 * separate instrument and must look like one.
 */
export default function PriceCard() {
  const t = useT();
  const tp = useTp();
  // Shared across tabs: picking a car on one screen must not leave the
  // next screen quietly answering about a different one.
  const { unit, setUnit, year, mileage } = useCar();

  const units = useAsync(() => api.priceUnits(), []);
  const chosen = unit || units.data?.find((u) => /Camry/.test(u.unit))?.unit
    || units.data?.[0]?.unit || '';

  // The chain, the explanation and the pressure sentence are written by the
  // server, so the language is passed and is a dependency.
  const { lang } = useLang();
  const price = useAsync(
    () => api.price({ unit: chosen, year: String(year.value), mileage: String(mileage.value), lang }),
    [chosen, year.value, mileage.value, lang], !!chosen);
  const gauge = useAsync(() => api.gauge({ unit: chosen, lang }), [chosen, lang], !!chosen);
  const pressure = useAsync(() => api.pressure({ unit: chosen, lang }), [chosen, lang], !!chosen);
  // The gauge counts days; a buyer plans in months, and every other
  // time-to-sell figure on the site is in months.
  const months = (days: number) => tp('about {n} months', { n: (days / 30.4375).toFixed(1) });

  if (units.error) {
    return <Card title="Resale price"
                 note="Sale prices are not available in this data, so no price forecast can be made."><div /></Card>;
  }

  const r = price.data;
  const f = r?.forecast;

  return (
    <>
      <Card title="Resale price in six months"
            note="What this car should sell for six months from now, and every step that got us there.">
        <div className="pform">
          <label><span>{t('car model')}</span>
            <CarPicker units={units.data ?? []} value={chosen} onChange={setUnit} />
          </label>
          <label><span>{t('model year')}</span>
            <input type="number" value={year.text} min={1995} max={2027}
                   aria-invalid={year.invalid}
                   onChange={(e) => year.set(e.target.value)} />
          </label>
          <label><span>{t('mileage (km)')}</span>
            <input type="number" value={mileage.text} min={1000} max={500000} step={5000}
                   aria-invalid={mileage.invalid}
                   onChange={(e) => mileage.set(e.target.value)} />
          </label>
        </div>

        {price.error && <Failed error={price.error} />}
        {price.loading && <Loading what="forecast" />}

        {r && r.issued === false && (
          <div className="flags">
            <div className="flag flag-block">
              <b>{t('no forecast')}</b> — {r.reason}
            </div>
          </div>
        )}

        {f && r?.issued !== false && (
          <>
            <div className="verdict" style={{ paddingBottom: 6 }}>
              <div className="big">${f.central.toLocaleString()}</div>
              <div className="lab">{t('central estimate')}</div>
            </div>
            <RangeBar lo={f.lo} mid={f.central} hi={f.hi} fmt="usd"
                      label={tp('Half of cars like this: {lo} - {hi}', { lo: usd(f.lo), hi: usd(f.hi) })} />
          </>
        )}
      </Card>

      {r?.chain && <div style={{ marginTop: 18 }}><ChainPanel chain={r.chain} /></div>}

      {gauge.data && (
        <Card title="How long it takes to sell" style={{ marginTop: 18 }}
              note="Shown next to the price, never folded into it. Asking more does not get
                    you more — it only ties your money up for longer.">
          <div className="stat"><span className="k">{t('this model')}</span>
            <span className="v">
              {gauge.data.unit_median_days != null
                ? months(gauge.data.unit_median_days)
                : tp('not enough sales yet — {n} of the 30 we need', { n: gauge.data.unit_rows })}
            </span></div>
          <div className="stat"><span className="k">{t('every car on the market')}</span>
            <span className="v">
              {gauge.data.market_median_days != null ? months(gauge.data.market_median_days) : '—'}
            </span></div>
          <div className="stat"><span className="k">{t('taken down without selling')}</span>
            <span className="v">
              {gauge.data.share_never_sold != null
                ? `${(gauge.data.share_never_sold * 100).toFixed(0)}%` : '—'}</span></div>
          <div className="stat"><span className="k">{t('of those still listed at 90 days, share that still sell')}</span>
            <span className="v">
              {gauge.data.long_wait_sale_chance != null
                ? `${(gauge.data.long_wait_sale_chance * 100).toFixed(0)}%` : '—'}</span></div>
          <div className="stat"><span className="k">{t('typical discount off the asking price')}</span>
            <span className="v">
              {gauge.data.ask_vs_final_gap != null
                ? `${(gauge.data.ask_vs_final_gap * 100).toFixed(0)}%` : '—'}</span></div>
          <MethodNote title="Why time-to-sell is kept apart from price">
            <p>
              {t('Raising the asking price does not raise the final sale price — it '
                 + 'only extends the wait. Overpriced listings sit longer and then sell '
                 + 'at the same market price. Folding time-to-sell into the price would '
                 + 'hide exactly that.')}
            </p>
          </MethodNote>
        </Card>
      )}

      {pressure.data && (
        <Card title="Buying pressure" style={{ marginTop: 18 }}
              note="How many of this model the company has been buying at auction lately, against its
                    own normal rate. Cars bought now reach the market in about five months, so
                    this is the earliest warning of a glut that exists.">
          <p className="conf" style={{ borderTop: 'none', paddingTop: 0 }}>
            {pressure.data.sentence}
          </p>
          <div className="stat"><span className="k">{t('buying rate vs its own normal')}</span>
            <span className="v">
              {pressure.data.pressure_share != null
                ? `${pressure.data.pressure_share.toFixed(2)}×` : t('no baseline')}</span></div>
          <div className="stat"><span className="k">{t('bought in the last 6 months')}</span>
            <span className="v">{pressure.data.buy_6m}</span></div>
          <div className="stat"><span className="k">{t('a normal 6 months would be')}</span>
            <span className="v">{pressure.data.buy_norm.toFixed(0)}</span></div>
        </Card>
      )}

      {r?.explanation && (
        <div style={{ marginTop: 18 }}><ExplainPanel e={r.explanation} /></div>
      )}
    </>
  );
}
