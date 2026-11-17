import { useCallback, useRef, useState } from 'react';
import { month as monthOf } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import { useRegisterNumbers } from '../../kit/explain/context';
import InfoTip from '../../kit/explain/InfoTip';
import Tour from '../../kit/explain/Tour';
import AnswerRow from '../../kit/ui/AnswerRow';
import FailState from '../../kit/ui/FailState';
import { LoadingState, PageHeader, Section } from '../../kit/ui';
import { lastDataDay, marketTabs } from './load';
import Field from '../../kit/ui/Field';
import { segmentLabel } from '../../lib/words';
import BodyTypeList from './BodyTypeList';
import ForwardChart from './ForwardChart';
import ForwardVerdict from './ForwardVerdict';
import { forwardLevels } from './forward';
import { MARKET_NUMBERS } from './numbers';
import RegimeRow from './RegimeRow';
import { useRegisterTourStarter } from '../../shell/tour';
import { MARKET_TOUR, presentSteps } from './tour';
import { useForwardView, useMeta } from './useForward';
import './market.css';

/**
 * #/market (spec 3.2, 4.11): "How many cars will sell?" for the whole market, next four
 * months, from the live forecast (/api/forward). The verdict first, the forecast chart
 * beside it on desktop, then one line per body type, the market-status row and the way
 * to the track record. Every state is in the URL; the old Volume tab lives on intact at
 * #/learn/record.
 *
 * FROZEN SIGNATURE (spec 11.4): default export, no props; reads its route with useRoute().
 */
export default function MarketPage() {
  const x = useTx();
  const route = useRoute();
  const meta = useMeta();
  const levels = forwardLevels(meta.data);
  const scope = x.t('the whole market');
  const { fw, view } = useForwardView('market', 'all', scope);
  useRegisterNumbers(MARKET_NUMBERS, view);
  const chartRef = useRef<HTMLDivElement>(null);
  const [touring, setTouring] = useState(false);
  const endTour = useCallback(() => setTouring(false), []);
  useRegisterTourStarter('market', () => setTouring(true));
  const toChart = () => chartRef.current?.scrollIntoView({ block: 'start' });
  const f = view?.f;
  // The sections below ask for their data only once the forecast above has its final height.
  const settled = !!view || !!fw.error;

  return (
    <main className="dl-page dl-page--wide mk-page" data-page="market">
      <PageHeader title={x.t('Market')}
                  sub={f ? <>{x.t('How many cars will sell?')} {x.tp('Next {n} months: {from} - {to}', {
                    n: f.months.length, from: monthOf(f.months[0], x.lang), to: monthOf(f.months[f.months.length - 1], x.lang),
                  })}</> : x.t('How many cars will sell?')}
                  dataDate={lastDataDay(meta.data?.asof)}
                  source={x.t('Our own sales records')}
                  tabs={marketTabs('market', x.t)} />

      <div className="mk-controls">
        <div data-tour="market.for">
          <Field label={x.t('Forecast for')} hint={x.t('The whole market, or one body type.')}
                 tip={x.t('Only the levels the live forecast covers are listed. Single car models are not forecast yet.')}
                 termId="grain">
            <select value="market" onChange={(e) => {
              const v = e.target.value;
              if (v !== 'market') route.go(['market', 'segment', v]);
            }}>
              <option value="market">{x.t('Whole market')}</option>
              {levels.segments.map((s) => <option key={s} value={s}>{segmentLabel(s, x.t)}</option>)}
            </select>
          </Field>
        </div>
        <p className="mk-arrivals">
          {x.t('Cars arriving: we forecast them too.')}{' '}
          <InfoTip label={x.t('Cars arriving')} termId="supply_mode"
                   text={x.t('A live forecast cannot know which cars will be listed next month: they are still at auction or on a ship. So it forecasts them too, and its test record is the one where arrivals were forecast as well.')} />
        </p>
      </div>

      <div className="mk-answer">
        <div className="mk-answer-verdict">
          {view ? (
            <ForwardVerdict view={view} kicker={x.tp('Whole market, next {n} months', { n: view.f.months.length })}
                            onChart={toChart} />
          ) : fw.error ? (
            <FailState what={x.t('the forecast for the whole market')} onRetry={fw.retry} error={fw.error} />
          ) : (
            <LoadingState what={x.t('the forecast for the whole market')} lines={5} onRetry={fw.retry} />
          )}
        </div>
        <div className="mk-answer-chart" ref={chartRef}>
          {f && <ForwardChart f={f} scope={scope} tourId="market.chart" />}
        </div>
      </div>

      <div className="mk-section">
        <Section title={x.t('By body type')} status={meta.data ? 'ready' : meta.error ? 'error' : 'loading'}>
          {meta.data ? <BodyTypeList segments={levels.segments} armed={settled} />
            : meta.error ? <FailState what={x.t('the list of body types')} onRetry={meta.retry} error={meta.error} />
            : <LoadingState what={x.t('the list of body types')} lines={4} onRetry={meta.retry} />}
        </Section>
      </div>

      <section className="mk-section mk-rows">
        <RegimeRow armed={settled} />
        <div data-tour="market.record">
          <AnswerRow label={x.t('How good are these forecasts?')} value={x.t('Track record')}
                     sub={x.t('How the same methods did on months that have already happened.')}
                     open={() => route.go(['learn', 'record'])} />
        </div>
      </section>

      <p className="mk-tour-link">
        <button type="button" className="dl-link" onClick={() => setTouring(true)}>{x.t('Show me how to read a forecast')}</button>
      </p>
      {touring && (
        <Tour id="market" onEnd={endTour}
              steps={presentSteps(MARKET_TOUR).map((s) => ({ target: s.target, title: x.t(s.title), body: x.t(s.body) }))} />
      )}
    </main>
  );
}
