import { api, type Meta } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import { chanceRising, evidence } from '../../lib/words';
import { monthYear, useLang, useT, useTp } from '../../lib/i18n';
import { useCar } from '../../lib/car';
import Card, { Failed, Loading } from '../../ui/Card';
import CarPicker from '../../ui/CarPicker';
import MethodNote from '../../ui/MethodNote';
import ReplayChart from '../../ui/ReplayChart';
import SurvivalChart from '../../ui/SurvivalChart';
import PriceTimeCurve from '../price/PriceTimeCurve';
import SignalBadge from '../../ui/SignalBadge';
import FlagList from '../../ui/FlagList';
import RangeBar from '../../kit/ui/RangeBar';
import { usd } from '../../kit/fmt';

/**
 * One car, all three targets, on one screen.
 *
 * The tabs answer one question each, which is right for working through a
 * question and wrong for making a decision — a buyer needs price, time-to-sell
 * and how the segment is moving in the same glance, because those three are
 * what the bid is made of.
 *
 * **Volume is shown at segment grain, and labelled as such.** Roughly 380 units
 * average under one sale a month; the tiering analysis found they carry 10% of
 * the market between them and cannot support a monthly trend. Rendering a
 * unit-level volume forecast here would contradict that finding to make the
 * layout tidier.
 */
export default function UnitView({ meta }: { meta: Meta }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  // Shared across tabs: picking a car on one screen must not leave the
  // next screen quietly answering about a different one.
  const { unit, setUnit, year, mileage } = useCar();
  const units = useAsync(() => api.priceUnits(), []);
  // The price engine's horizon is 6 months; `meta.horizon` is the VOLUME
  // harness's 4. Borrowing it labelled a six-month forecast "4 months" and
  // dated it two months early — the kind of wrong that reads as fine.
  const targets = useAsync(() => api.targets(), []);
  const priceH = targets.data?.price.horizon_months ?? 6;
  const chosenRow = (units.data ?? []).find((u) => u.unit === unit)
    ?? units.data?.find((u) => /Camry/.test(u.unit))
    ?? units.data?.[0];
  const chosen = chosenRow?.unit ?? '';

  // Derived, never chosen. A body type is a fact about the model — offering it
  // as a dropdown let a reader put a Camry's price beside a Large SUV's volume
  // trend, and the screen showed both without a word.
  const segment = chosenRow?.segment ?? '';

  // `lang` is passed and is a dependency wherever the server writes prose (the
  // chain's sentences, the gauge's sentences, the explanation): passed because
  // this effect runs before the language provider stores the new choice.
  const price = useAsync(
    () => api.price({ unit: chosen, year: String(year.value), mileage: String(mileage.value), lang }),
    [chosen, year.value, mileage.value, lang], !!chosen);
  const dur = useAsync(() => api.duration({ unit: chosen, lang }), [chosen, lang], !!chosen);
  const pt = useAsync(
    () => api.pricetime({ unit: chosen, year: String(year.value),
                          mileage: String(mileage.value) }),
    [chosen, year.value, mileage.value], !!chosen);
  const gauge = useAsync(() => api.gauge({ unit: chosen, lang }), [chosen, lang], !!chosen);

  const lastOrigin = meta.origins[meta.origins.length - 1];
  // A snapshot only answers at the grains it was back-tested at, and `meta.grains`
  // is the list. This screen asks for segment grain unconditionally, which on a
  // snapshot back-tested only at market grain put a raw
  // "Error: 404 /api/replay?origin=…&grain=segment&…" on the page — internal
  // vocabulary and a URL, in English, in front of a dealer. The request is now
  // gated on the same list the volume tab's dropdown is built from, and the
  // absence is explained rather than thrown.
  const hasSegment = meta.grains.includes('segment');
  const canVol = hasSegment && !!segment;
  const vol = useAsync(
    () => api.replay({ origin: lastOrigin, grain: 'segment', key: segment,
                       supply: 'actual', approach: 'mixture_equal' }),
    [lastOrigin, segment], canVol);
  const volWhy = useAsync(
    () => api.explain({ origin: lastOrigin, grain: 'segment', key: segment,
                        supply: 'actual', approach: 'mixture_equal', lang }),
    [lastOrigin, segment, lang], canVol);

  const f = price.data?.forecast;
  const r = price.data;
  const horizonDate = monthYear(new Date(
    new Date(meta.asof + 'T00:00:00').setMonth(
      new Date(meta.asof + 'T00:00:00').getMonth() + Math.round(priceH)),
  ), lang);

  return (
    <>
      <p className="intro">
        {t('The three forecasts a buying decision rests on, for one car: what it will '
           + 'be worth, how long your money is tied up, and which way its part of the '
           + 'market is moving. Each is the same model the other tabs show, gathered '
           + 'here rather than recomputed.')}
      </p>

      <Card title="The car">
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
          <label><span>{t('body type')}</span>
            <output className="derived">
              {segment || '—'}
            </output>
          </label>
        </div>
      </Card>

      {/* No list of cars means the API could not be reached (or this data
          has no prices). Everything below hangs off a chosen car, so without
          this the three cards sat on "loading…" forever and the body-type card
          said "no body type recorded", which is false: nothing was asked. */}
      {units.error ? (
        <div className="card" style={{ marginTop: 14 }} role="alert">
          <h2>{t('Could not reach the forecasts')}</h2>
          <p className="note">
            {t('The list of cars did not load, so nothing on this screen can be worked out. Check that the Demand Lab server is running, then reload the page.')}
          </p>
          <Failed error={units.error} />
        </div>
      ) : units.loading ? <Loading what="the list of cars" /> : (
      <>
      <div className="triple">
        <Card title={tp('Worth in {n} months', { n: Math.round(priceH) })}>
          {price.error ? <Failed error={price.error} />
            : price.loading ? <Loading />
            : f ? (
              <>
                <div className="verdict" style={{ paddingTop: 4, paddingBottom: 6 }}>
                  <div className="big">${f.central.toLocaleString()}</div>
                  <div className="lab">{t('by')} {horizonDate}</div>
                </div>

                {/* A bare range invites the reader to read it as best and worst
                    case. It is neither — half of these cars sell outside it —
                    so the band is drawn with the centre marked and the meaning
                    written under it rather than left to be assumed. */}
                <RangeBar lo={f.lo} mid={f.central} hi={f.hi} fmt="usd"
                          label={tp('Half of cars like this: {lo} - {hi}', { lo: usd(f.lo), hi: usd(f.hi) })} />

                {/* The working. Three numbers with no arithmetic between them
                    is something to believe or not; the steps can be argued
                    with, which is the point of showing them. */}
                {r?.chain && (
                  <div className="ministeps">
                    <div className="ms">
                      <span className="ms-k">{t('cars like this sell for')}</span>
                      <span className="ms-v">${Math.round(r.chain.base ?? 0).toLocaleString()}</span>
                    </div>
                    {r.chain.components.filter((c) => Math.abs(c.effect_pct) >= 0.05)
                      .map((c) => (
                      <div className="ms" key={c.name}>
                        <span className="ms-k">{t(c.name.replace(/_/g, ' '))}</span>
                        <span className="ms-v" style={{
                          color: c.effect_pct > 0 ? 'var(--s3)' : 'var(--s5)' }}>
                          {c.effect_pct > 0 ? '+' : ''}{c.effect_pct.toFixed(1)}%
                        </span>
                      </div>
                    ))}
                    <div className="ms ms-total">
                      <span className="ms-k">{tp('this car, {n} months out', { n: Math.round(priceH) })}</span>
                      <span className="ms-v">${f.central.toLocaleString()}</span>
                    </div>
                  </div>
                )}

                {r?.coefficients && (
                  <p className="ministeps-note">
                    {/* One translatable sentence rather than five fragments
                        glued around <b> tags — the glue is what makes a string
                        untranslatable, because the word order it assumes is
                        English word order. */}
                    {tp('Prices for this model move {rate}% a year, so waiting costs '
                        + 'about ${cost} a month. Fitted on {n} past sales.', {
                      rate: (r.coefficients.depreciation_pct_yr > 0 ? '+' : '')
                            + r.coefficients.depreciation_pct_yr,
                      cost: Math.abs(Math.round((f.adjusted - f.central) / priceH))
                              .toLocaleString(),
                      n: r.coefficients.fitted_on_sales.toLocaleString(),
                    })}
                  </p>
                )}
                <FlagList flags={r?.chain?.flags} />
              </>
            ) : !chosen ? <div className="note">{t('choose a car above')}</div>
              : <div className="note">{t('no forecast for this car')}</div>}
        </Card>

        <Card title={t('Time to sell')}>
          {dur.error ? <Failed error={dur.error} />
            : dur.data ? (
            <div className="verdict" style={{ paddingTop: 4 }}>
              <div className="big">
                {dur.data.median_months_to_sell?.toFixed(1) ?? '—'}
                <span style={{ fontSize: 15, fontWeight: 500 }}> {t('mo')}</span>
              </div>
              <div className="lab">
                {t('half sold by then')} · {(dur.data.p_never_sells * 100).toFixed(0)}% {t('never sell')}
              </div>
            </div>
          ) : dur.loading ? <Loading />
            : <div className="note">{t('no time-to-sell estimate for this car')}</div>}
        </Card>

        {/* Without a body type the interpolated title renders as a bare
            "— volume", so the generic heading is used instead of a sentence
            with a hole in it. */}
        <Card title={segment ? tp('{seg} volume', { seg: segment })
                             : t('Trend for this body type')}>
          {!hasSegment ? (
            <p className="note" style={{ margin: 0 }}>
              {t('This set of market data has not been checked at body-type level yet, '
                 + 'so there is no trend to show for this car’s body type. The price and '
                 + 'time-to-sell figures above are unaffected.')}
            </p>
          ) : !segment ? (
            <p className="note" style={{ margin: 0 }}>
              {t('We do not have a body type recorded for this model, and the trend is '
                 + 'measured per body type.')}
            </p>
          ) : vol.error ? <Failed error={vol.error} />
            : vol.data?.trend?.p_rising != null ? (
            <div className="verdict" style={{ paddingTop: 4 }}>
              <div className="big" style={{
                color: vol.data.trend.p_rising >= 0.65 ? 'var(--s3)'
                  : vol.data.trend.p_rising <= 0.35 ? 'var(--s5)' : 'var(--muted)',
                fontSize: 24,
              }}>
                {t(vol.data.trend.p_rising >= 0.65 ? 'rising'
                  : vol.data.trend.p_rising <= 0.35 ? 'falling' : 'flat')}
              </div>
              <div className="lab">
                {tp(chanceRising(vol.data.trend.p_rising).key, chanceRising(vol.data.trend.p_rising).vars)}
                <br />
                <span style={{ color: 'var(--muted)' }}>
                  {tp('for {seg} as a whole, not this one model', { seg: segment })}
                </span>
              </div>
            </div>
          ) : vol.loading ? <Loading />
            : <div className="note">{t('no trend to show for this body type')}</div>}
        </Card>
      </div>

      {volWhy.data?.signal && volWhy.data.signal !== 'strong' && (
        <div style={{ margin: '14px 0' }}><SignalBadge signal={volWhy.data.signal} /></div>
      )}

      <div className="cols">
        {dur.data && (
          <Card title="What happens to a car listed today"
                note={tp(evidence(dur.data.n_at_risk).key, evidence(dur.data.n_at_risk).vars)}>
            <SurvivalChart d={dur.data} />
            {gauge.data && gauge.data.sentences.length > 0 && (
              <ul className="caveats" style={{ color: 'var(--ink2)', marginTop: 10 }}>
                {gauge.data.sentences.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            )}
          </Card>
        )}

        {pt.data && (
          <Card title="What asking more costs you in waiting"
                note="The same car at a higher price still sells — it just sits longer.
                      This is how much longer, for this car at this mileage and year.">
            <PriceTimeCurve p={pt.data} />
            <MethodNote title="Why this is not simply 'dearer cars sell slower'">
              <p>
                {t('Comparing dear cars with cheap ones would measure the cars, not the '
                   + 'price. A car listed above its model’s usual price is usually a '
                   + 'better car — cleaner, better history, better photographs — and the '
                   + 'seller can see all of that. Done that way the numbers come out '
                   + 'backwards, saying that asking more sells faster.')}
              </p>
              <p>
                {tp('So the price effect here comes from {n} cars that were listed a '
                    + 'second time at a different price. The car is the same car, so '
                    + 'everything about it cancels and only the price moved. Cutting the '
                    + 'ask by a tenth lifts the chance of selling from {a}% to about '
                    + '{b}%.',
                    { n: String(pt.data.slope.n_cars),
                      a: String(Math.round(pt.data.slope.base_rate * 100)),
                      b: String(Math.round(
                        (() => { const o = pt.data.slope.base_rate / (1 - pt.data.slope.base_rate)
                                   * Math.pow(0.9, pt.data.slope.beta);
                                 return o / (1 + o); })() * 100)) })}
              </p>
              <p>
                {t('It is still not an experiment. Someone who cuts a price may differ '
                   + 'from someone who does not, in ways we cannot see. It is the best '
                   + 'this data allows, and the direction is at least the right way round.')}
              </p>
            </MethodNote>
          </Card>
        )}

        {vol.data && (
          <Card title={tp('How {seg} has been moving', { seg: segment })}
                note={tp('Sales of every {seg} on the market, month by month, with the '
                         + 'most recent forecast we can check against what actually '
                         + 'happened.', { seg: segment })}>
            <ReplayChart r={vol.data} />
            <MethodNote title="Why this shows the whole body type, not just this model">
              <p>
                {t('About 380 models average under one sale a month and carry roughly '
                   + '10% of the market between them. A monthly trend for one of those '
                   + 'is noise wearing a confident font, so the trend call is made at '
                   + 'body-type level and estimation stays per model.')}
              </p>
            </MethodNote>
          </Card>
        )}
      </div>
      </>
      )}
    </>
  );
}
