import { useEffect, useId, useMemo, useState } from 'react';
import type { T } from '../../kit/i18n';
import { useCard, useRegisterNumbers, useRegisterScreens } from '../../kit/explain/context';
import Num from '../../kit/explain/Num';
import type { ScreenDef } from '../../kit/explain/context';
import { count, ratio, usd } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import AnswerRow from '../../kit/ui/AnswerRow';
import FailState, { Skeleton } from '../../kit/ui/FailState';
import Field from '../../kit/ui/Field';
import NumberInput from '../../kit/ui/NumberInput';
import RangeBar from '../../kit/ui/RangeBar';
import VerdictCard from '../../kit/ui/VerdictCard';
import { WarnBox } from '../../kit/ui/WarnBox';
import CarPicker from '../../ui/CarPicker';
import DigitsInput from './DigitsInput';
import { modelName } from './generations';
import {
  BUYING_PRESSURE, FORMULA_MONTHS, formulaWarnings, monthsShort, NEVER_SELLS, pressureWord,
  RESALE_6M, resale6mConfidence, TIME_TO_SELL, timeToSellConfidence, timeToSellMonths,
} from './numbers';
import { PriceFormulaTrail, PriceTimeSheetBody, useTimeToSell } from './sheets';
import { useCarModelSource } from './source';
import type { PressureData, Resale6mData } from './types';
import './carmodel.css';

/**
 * Car, model-only answer (spec 4.4): `#/car/model/<unit>?year=&km=`.
 *
 * FROZEN SIGNATURE (spec 11.3 WP4, 11.4): ModelAnswer({ unit, year, km }). Optional
 * `onChange` replaces the default, which rewrites the route (year / km edits replace the
 * history entry; a new car model pushes one). An empty or invalid `unit` falls back to the
 * price formula's golden example (Toyota Camry 2012-2017); an invalid year or km to the
 * visible defaults 2015 and 180,000 km.
 *
 * NO BID on this path (decision D1): a bid needs the car's own damage, title and auction
 * date, so the verdict says "paste the VIN for a bid". DecideCard's model-only waterfall is
 * kept unreferenced (spec 11.3 WP4.2).
 *
 * The headline is "Worth in 6 months" because /api/price forecasts a fixed 6 months ahead
 * and this mode has no auction date. It is NOT the VIN answer's canonical resale (the
 * resale at the car's expected sale date, which the bid uses); its sheet says so.
 *
 * Renders the whole page body: a <section className="dl-page"> with the page's h1, so
 * CarPage (WP3) returns it as is, without a page wrapper of its own (the shell owns <main>).
 */

export const DEFAULT_UNIT = 'TOYOTA Camry [XV50]';
export const DEFAULT_YEAR = 2015;
export const DEFAULT_KM = 180_000;
const YEAR_MIN = 1995, YEAR_MAX = 2027, KM_MIN = 1000, KM_MAX = 500_000;

const RESALE_SPECS = { RESALE_6M };
const TTS_SPECS = { TIME_TO_SELL, NEVER_SELLS };
const PRESSURE_SPECS = { BUYING_PRESSURE };

export interface ModelChoice { unit: string; year: number; km: number }

export default function ModelAnswer({ unit, year, km, onChange }: {
  unit: string; year: number; km: number;
  onChange?: (next: ModelChoice) => void;
}) {
  const x = useTx();
  const route = useRoute();
  const src = useCarModelSource();
  const headingId = useId();

  const y = Number.isFinite(year) && year >= YEAR_MIN && year <= YEAR_MAX ? Math.round(year) : DEFAULT_YEAR;
  const k = Number.isFinite(km) && km >= KM_MIN && km <= KM_MAX ? Math.round(km) : DEFAULT_KM;

  const units = useApi((s) => src!.units(s), [src], { enabled: !!src });
  const list = units.data ?? [];
  const chosen = unit || list.find((u) => u.unit === DEFAULT_UNIT)?.unit || list[0]?.unit || '';
  const row = list.find((u) => u.unit === chosen) ?? null;

  const go = (next: ModelChoice) => {
    if (onChange) { onChange(next); return; }
    route.go(['car', 'model', next.unit], { year: next.year, km: next.km }, next.unit === chosen);
  };

  const on = !!src && !!chosen;
  const price = useApi((s) => src!.price({ unit: chosen, year: y, km: k }, s), [src, chosen, y, k], { enabled: on });
  const pressure = useApi((s) => src!.pressure(chosen, s), [src, chosen], { enabled: on });
  const tts = useTimeToSell(chosen, { year: y, km: k });
  const card = useCard(on ? 'price_chain' : null, { live: true });
  // The verdict waits for the formula's test block (its confidence word), but never more
  // than 15 s (spec 4.21): after that it goes ahead and says the test could not be loaded.
  const [cardLate, setCardLate] = useState(false);
  useEffect(() => {
    setCardLate(false);
    if (!on) return;
    const id = setTimeout(() => setCardLate(true), 15_000);
    return () => clearTimeout(id);
  }, [on, chosen]);
  const cardSettled = !card.loading || cardLate;

  const issued = !!price.data && price.data.issued !== false && !!price.data.forecast;
  const resaleData = useMemo<Resale6mData | null>(() => (
    issued && cardSettled
      ? { unit: chosen, year: y, km: k, price: price.data!, card: card.loading ? null : card.data, sales: row?.sales ?? null }
      : null
  ), [issued, cardSettled, card.loading, card.data, chosen, y, k, price.data, row?.sales]);
  const pressureData = useMemo<PressureData | null>(
    () => (pressure.data ? { unit: chosen, pressure: pressure.data } : null), [chosen, pressure.data]);

  useRegisterNumbers(RESALE_SPECS, resaleData);
  useRegisterNumbers(TTS_SPECS, chosen ? tts.data : null);
  useRegisterNumbers(PRESSURE_SPECS, pressureData);

  const screens = useMemo<Record<string, ScreenDef>>(() => ({
    carmodel_formula: {
      title: x.t('How the price formula built it'),
      render: () => <PriceFormulaTrail unit={chosen} year={y} km={k} data={price.data ?? undefined} />,
    },
    carmodel_asking: {
      title: x.t('Asking more vs waiting'),
      render: () => <PriceTimeSheetBody unit={chosen} year={y} km={k} data={tts.data.pricetime} />,
    },
  }), [x, chosen, y, k, price.data, tts.data.pricetime]);
  useRegisterScreens(screens);

  if (!src) {
    return (
      <section className="dl-page cm-answer" aria-labelledby={headingId}>
        <h1 id={headingId}>{x.t('Estimate by model')}</h1>
        <p className="cm-note">{x.t('Estimating by model is not available in this app.')}</p>
      </section>
    );
  }

  const seg = row?.segment ?? null;
  const months = timeToSellMonths(tts.data);
  const never = tts.data.duration?.p_never_sells;
  const share = pressure.data?.pressure_share;

  return (
    <section className="dl-page cm-answer" aria-labelledby={headingId}>
      <h1 id={headingId}>{x.t('Estimate by model')}</h1>

      <div className="cm-form">
        <Field label={x.t('Car model')}
               hint={row ? x.tp('{n} past sales of this model in our records', { n: count(row.sales) })
                 : x.t('Type any part of the make, the model or the years.')}
               tip={x.t('A car model and its generation, with the years it was made. The number of past sales says how much the answer rests on.')}
               termId="unit">
          <CarPicker units={list} value={chosen} onChange={(u) => go({ unit: u, year: y, km: k })} />
        </Field>
        <div className="cm-form-pair">
          <Field label={x.t('Year')} hint={x.tp('Model year, {a} to {b}', { a: YEAR_MIN, b: YEAR_MAX })}>
            <DigitsInput value={y} min={YEAR_MIN} max={YEAR_MAX}
                         onCommit={(v) => go({ unit: chosen, year: v, km: k })} />
          </Field>
          <Field label={x.t('Mileage, km')} hint={x.t('As on the odometer, in kilometres')}>
            <NumberInput value={k} min={KM_MIN} max={KM_MAX}
                         onChange={(v) => { if (v != null && v !== k) go({ unit: chosen, year: y, km: v }); }} />
          </Field>
        </div>
      </div>

      {units.error ? (
        <FailState what={x.t('the list of car models')} onRetry={units.retry} error={units.error} />
      ) : !chosen ? (
        units.loading ? <Skeleton lines={4} label={x.t('Working out the price')} />
          : <p className="cm-note">{x.t('No car models are priced in this data.')}</p>
      ) : (
        <>
          {row && (
            <p className="cm-bodytype">
              {seg ? x.tp('Body type: {seg} (from our records)', { seg: x.t(seg) })
                : x.t('We do not have a body type for this model.')}
            </p>
          )}

          <Verdict x={x} loading={(price.loading && !price.data) || (issued && !cardSettled)}
                   error={price.error} retry={price.retry} data={resaleData}
                   refused={price.data && price.data.issued === false ? (price.data.reason ?? '') : null}
                   busy={price.loading && !!price.data}
                   onVin={() => route.go('/car')} />

          <div className="cm-rows">
            <AnswerRow label={x.t('How the price formula built it')} value={null}
                       sub={x.t('Every step, and why it moved the price')}
                       open="screen:carmodel_formula" />
            <AnswerRow label={x.t('Time to sell')}
                       value={months != null ? monthsShort(months, x)
                         : tts.loading ? x.t('Loading') : x.t('not available')}
                       sub={never != null ? x.tp('average for the cars that sell; {n} in 100 never sell', { n: Math.round(never * 100) })
                         : tts.error ? x.t('Could not be loaded: open for details') : undefined}
                       level={months != null ? timeToSellConfidence(tts.data).level : undefined}
                       tone={months != null ? 'normal' : 'muted'}
                       open="number:time_to_sell" />
            <AnswerRow label={x.t('Asking more vs waiting')} value={null}
                       sub={x.t('What a higher asking price costs in waiting')}
                       open="screen:carmodel_asking" />
            <AnswerRow label={x.t('Buying pressure')}
                       value={pressure.data
                         ? (share != null ? x.tp('{r} normal', { r: ratio(share) }) : x.t('no baseline'))
                         : pressure.loading ? x.t('Loading') : x.t('not available')}
                       sub={pressure.data ? x.t(pressureWord(share)) : undefined}
                       tone={pressure.data ? 'normal' : 'muted'}
                       open={pressureData ? 'number:buying_pressure' : () => pressure.retry()} />
            {seg && (
              <AnswerRow label={x.tp('Where this body type is heading: {seg}', { seg: x.t(seg) })} value={null}
                         sub={x.t('Sales of the whole body type, next 4 months')}
                         open={() => route.go(['market', 'segment', seg])} />
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** The verdict card: worth in 6 months, its confidence, two reasons, no bid. */
function Verdict({ x, loading, error, retry, data, refused, busy, onVin }: {
  x: T;
  loading: boolean; error: string | null; retry: () => void;
  data: Resale6mData | null; refused: string | null; busy: boolean; onVin: () => void;
}) {
  if (loading) return <Skeleton lines={4} label={x.t('Working out the price')} />;
  if (error) return <FailState what={x.t('the price for this car')} onRetry={retry} error={error} />;
  if (refused !== null) {
    return (
      <WarnBox title={x.t('No price for this car')}>
        {/* server prose: translated where the dictionary has it (thin_data has one) */}
        <p>{refused ? x.t(refused) : x.t('The price formula could not form a price for this car.')}</p>
      </WarnBox>
    );
  }
  if (!data) return null;
  const f = data.price.forecast;
  const conf = resale6mConfidence(data);
  const warnings = formulaWarnings(data, x);
  const fitted = data.price.coefficients?.fitted_on_sales;
  return (
    <VerdictCard
      kicker={x.tp('Worth in {n} months', { n: FORMULA_MONTHS })}
      value={<Num value={f.central} fmt="usd" explain={RESALE_6M} data={data} size="hero" />}
      level={conf.level}
      reasons={[
        fitted != null ? x.tp('From {n} past sales of this model.', { n: count(fitted) })
          : x.tp('Model: {car}.', { car: modelName(data.unit) }),
        x.t('For a bid, paste the lot’s VIN: the bid needs the car’s own damage, title and auction date.'),
      ]}
      extra={(
        <>
          <div className="cm-verdict-range">
            <RangeBar lo={f.lo} mid={f.central} hi={f.hi} fmt="usd"
                      label={x.tp('Half of cars like this: {lo} - {hi}', { lo: usd(f.lo), hi: usd(f.hi) })} />
          </div>
          {warnings.length > 0 && <WarnBox><ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></WarnBox>}
        </>
      )}
      action={{ label: x.t('Paste a VIN instead'), onClick: onVin }}
      busy={busy}
      tourId="carmodel.verdict"
    />
  );
}

