import { useRef } from 'react';
import { api } from '../../api/client';
import type { PriceUnit } from '../../api/client';
import { count } from '../../kit/fmt';
import { modelName as carName } from '../carmodel/generations';
import { useTx } from '../../kit/i18n';
import { ROUTES, buildHash, match, useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import { useRegisterNumbers } from '../../kit/explain/context';
import AnswerRow from '../../kit/ui/AnswerRow';
import FailState from '../../kit/ui/FailState';
import { LoadingState, PageHeader } from '../../kit/ui';
import Field from '../../kit/ui/Field';
import Fold from '../../kit/ui/Fold';
import { segmentLabel } from '../../lib/words';
import ForwardChart from './ForwardChart';
import ForwardVerdict from './ForwardVerdict';
import { forwardLevels } from './forward';
import { MARKET_NUMBERS } from './numbers';
import { useForwardView, useMeta } from './useForward';
import { lastDataDay } from './load';
import './market.css';

/** Models shown before "more" (most sold first). */
const TOP_MODELS = 8;

/**
 * #/market/segment/<seg> and #/market/model/<unit> (spec 3.2, 4.12): one body type's
 * next four months, the same verdict card and chart as the whole market, and the car
 * models in it, most sold first. A level /api/forward does not cover (single car models,
 * today) gets a plain sentence saying so and where to go instead, never an empty chart.
 *
 * FROZEN SIGNATURE (spec 11.4): default export, no props; reads its route with useRoute().
 */
export default function SegmentPage() {
  const x = useTx();
  const route = useRoute();
  const meta = useMeta();
  const seg = match(ROUTES.marketSegment, route.path)?.seg ?? null;
  const unit = match(ROUTES.marketModel, route.path)?.unit ?? null;
  const levels = forwardLevels(meta.data);

  if (!meta.data) {
    return (
      <main className="dl-page dl-page--wide mk-page" data-page="market.segment">
        <PageHeader title={seg ? segmentLabel(seg, x.t) : unit ? carName(unit) : x.t('How many cars will sell?')}
                    back={{ href: buildHash('/market'), label: x.t('Market') }} />
        {meta.error ? <FailState what={x.t('the list of forecasts')} onRetry={meta.retry} error={meta.error} />
          : <LoadingState what={x.t('the list of forecasts')} lines={5} onRetry={meta.retry} />}
      </main>
    );
  }
  if (unit) return <ModelNotCovered unit={unit} covered={levels.units} />;
  // Links from a car's body type may differ in case ("sedan" vs "Sedan"): match either.
  const known = seg ? levels.segments.find((s) => s.toLowerCase() === seg.toLowerCase()) : undefined;
  if (!known) return <NoSuchSegment seg={seg} segments={levels.segments} />;
  return <SegmentAnswer seg={known} segments={levels.segments} />;
}

function SegmentAnswer({ seg, segments }: { seg: string; segments: string[] }) {
  const x = useTx();
  const route = useRoute();
  const meta = useMeta();
  const label = segmentLabel(seg, x.t);
  const { fw, view } = useForwardView('segment', seg, label);
  useRegisterNumbers(MARKET_NUMBERS, view);
  const chartRef = useRef<HTMLDivElement>(null);
  const n = view?.f.months.length ?? 4;
  return (
    <main className="dl-page dl-page--wide mk-page" data-page="market.segment">
      <PageHeader title={x.tp('{seg}: next {n} months', { seg: label, n })}
                  back={{ href: buildHash('/market'), label: x.t('Market') }}
                  dataDate={lastDataDay(meta.data?.asof)} source={x.t('Our own sales records')} />

      <div className="mk-controls">
        <Field label={x.t('Forecast for')} hint={x.t('The whole market, or one body type.')} termId="grain">
          <select value={seg} onChange={(e) => {
            const v = e.target.value;
            if (v === 'market') route.go(['market']); else route.go(['market', 'segment', v]);
          }}>
            <option value="market">{x.t('Whole market')}</option>
            {segments.map((s) => <option key={s} value={s}>{segmentLabel(s, x.t)}</option>)}
          </select>
        </Field>
      </div>

      <div className="mk-answer">
        <div className="mk-answer-verdict">
          {view ? (
            <ForwardVerdict view={view} kicker={x.tp('{seg}, next {n} months', { seg: label, n })}
                            onChart={() => chartRef.current?.scrollIntoView({ block: 'start' })} />
          ) : fw.error ? (
            <FailState what={x.tp('the forecast for {seg}', { seg: label })} onRetry={fw.retry} error={fw.error} />
          ) : (
            <LoadingState what={x.tp('the forecast for {seg}', { seg: label })} lines={5} onRetry={fw.retry} />
          )}
        </div>
        <div className="mk-answer-chart" ref={chartRef}>
          {view && <ForwardChart f={view.f} scope={label} />}
        </div>
      </div>

      <section className="mk-section">
        <h2>{x.t('Car models in it, most sold first')}</h2>
        <ModelsIn seg={seg} />
      </section>

      <section className="mk-section mk-rows">
        <AnswerRow label={x.t('How good are these forecasts?')} value={x.t('Track record')}
                   sub={x.t('How the same methods did on months that have already happened.')}
                   open={() => route.go(['learn', 'record'], { level: 'segment', key: seg, supply: 'forecast' })} />
        <AnswerRow label={x.t('The whole market')} value={x.t('Back')} open={() => route.go(['market'])} />
      </section>
    </main>
  );
}

/** The car models in a body type, from the price data (/api/price/units carries each one's body type). */
function ModelsIn({ seg }: { seg: string }) {
  const x = useTx();
  const route = useRoute();
  const units = useApi(() => api.priceUnits(), []);
  if (units.error) return <FailState what={x.t('the car models in it')} onRetry={units.retry} error={units.error} />;
  if (!units.data) return <LoadingState what={x.t('the car models in it')} lines={3} onRetry={units.retry} />;
  const list = units.data.filter((u) => u.segment === seg || (seg === '(unsegmented)' && !u.segment))
    .sort((a, b) => b.sales - a.sales);
  if (!list.length) return <p className="mk-note">{x.t('We have no car models recorded with this body type.')}</p>;
  const row = (u: PriceUnit) => (
    <AnswerRow key={u.unit} label={carName(u.unit)} value={x.tp('{n} sales', { n: count(u.sales) })}
               sub={x.t('Its price and time to sell')}
               open={() => route.go(['car', 'model', u.unit])} />
  );
  return (
    <div className="mk-list">
      <p className="mk-note">{x.t('We forecast whole body types, not single models: each model opens its price and time to sell.')}</p>
      {list.slice(0, TOP_MODELS).map(row)}
      {list.length > TOP_MODELS && (
        <Fold title={x.t('More models')} count={list.length - TOP_MODELS}>{list.slice(TOP_MODELS).map(row)}</Fold>
      )}
    </div>
  );
}

function ModelNotCovered({ unit, covered }: { unit: string; covered: boolean }) {
  const x = useTx();
  const route = useRoute();
  const units = useApi(() => api.priceUnits(), []);
  const seg = units.data?.find((u) => u.unit === unit)?.segment ?? null;
  return (
    <main className="dl-page dl-page--wide mk-page" data-page="market.model">
      <PageHeader title={x.tp('{car}: next 4 months', { car: carName(unit) })} back={{ href: buildHash('/market'), label: x.t('Market') }} />
      <p className="mk-lede">
        {covered
          ? x.t('This model is not in the forecast list of this copy of the data.')
          : x.t('We do not forecast single car models yet. The live forecast covers the whole market and each body type.')}
      </p>
      <section className="mk-rows">
        {seg && (
          <AnswerRow label={x.tp('Where {seg} is heading', { seg: segmentLabel(seg, x.t) })} value={x.t('Forecast')}
                     open={() => route.go(['market', 'segment', seg])} />
        )}
        <AnswerRow label={carName(unit)} value={x.t('Its price and time to sell')}
                   open={() => route.go(['car', 'model', unit])} />
        <AnswerRow label={x.t('The whole market')} value={x.t('Forecast')} open={() => route.go(['market'])} />
      </section>
    </main>
  );
}

function NoSuchSegment({ seg, segments }: { seg: string | null; segments: string[] }) {
  const x = useTx();
  const route = useRoute();
  return (
    <main className="dl-page dl-page--wide mk-page" data-page="market.segment">
      <PageHeader title={seg ? segmentLabel(seg, x.t) : x.t('How many cars will sell?')} back={{ href: buildHash('/market'), label: x.t('Market') }} />
      <p className="mk-lede">{x.t('There is no forecast for this body type. These are the ones we forecast:')}</p>
      <section className="mk-rows">
        {segments.map((s) => (
          <AnswerRow key={s} label={segmentLabel(s, x.t)} value={x.t('Forecast')} open={() => route.go(['market', 'segment', s])} />
        ))}
        <AnswerRow label={x.t('The whole market')} value={x.t('Forecast')} open={() => route.go(['market'])} />
      </section>
    </main>
  );
}
