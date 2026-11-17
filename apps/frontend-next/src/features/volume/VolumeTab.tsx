import { useMemo, useState } from 'react';
import { api } from '../../api/client';
import type { Meta, Replay } from '../../api/client';
import { count, month as monthOf } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import AnswerRow from '../../kit/ui/AnswerRow';
import ChartFrame from '../../kit/ui/ChartFrame';
import FailState from '../../kit/ui/FailState';
import { LoadingState } from '../../kit/ui';
import Field from '../../kit/ui/Field';
import Fold from '../../kit/ui/Fold';
import Segmented from '../../kit/ui/Segmented';
import HorizonChart, { HorizonNote } from '../../ui/HorizonChart';
import PathFan from '../../ui/PathFan';
import ReplayChart, { ReplayLegend } from '../../ui/ReplayChart';
import RolloutStrip from '../../ui/RolloutStrip';
import { methodName, segmentLabel } from '../../lib/words';
import CompareReplays from '../compare/CompareReplays';
import Leaderboard from '../compare/Leaderboard';
import ExplainPanel from '../explain/ExplainPanel';
import TrendCard from '../simulate/TrendCard';
import '../market/market.css';

/** The track record scores months from here on, the same window for every method. */
export const SINCE = '2024-01-01';

/** Everything the record page puts in its URL (spec 3.2: #/learn/record?level=&key=&origin=&method=&supply=). */
export interface RecordState {
  grain: string;
  key: string;
  supply: string;
  approach: string;
  origin: string;
}

/** The state, made valid against what this copy of the data actually carries. */
export function validRecord(meta: Meta, s: Partial<RecordState>): RecordState {
  const grain = s.grain && meta.grains.includes(s.grain) ? s.grain : 'market';
  const segs = meta.segments;
  const key = grain === 'market' ? 'all'
    : s.key && segs.includes(s.key) ? s.key : segs.includes('Sedan') ? 'Sedan' : segs[0] ?? 'all';
  // Only the supply modes this grain was back-tested at: a mode that is absent here has no
  // cells, and asking for it used to answer with a raw 404.
  const modes = meta.supply_by_grain?.[grain] ?? ['actual'];
  const supply = s.supply && modes.includes(s.supply) ? s.supply : modes[0];
  const approach = s.approach && meta.approaches.includes(s.approach) ? s.approach
    : meta.approaches.includes('mixture_equal') ? 'mixture_equal' : meta.approaches[0];
  const origin = s.origin && meta.origins.includes(s.origin) ? s.origin
    : meta.origins.includes('2025-01-01') ? '2025-01-01' : meta.origins[meta.origins.length - 1];
  return { grain, key, supply, approach, origin };
}

/**
 * The track record (spec 4.13): the old "How many will sell" tab, intact and relabelled.
 * "Check a past month: pretend it is Jan 2025, how would we have done?". Nothing here is a
 * live prediction, and that is the point: a forecast about the past can be checked.
 *
 * Controlled by the record page (TrackRecordPage puts every choice in the URL); without
 * `state` it keeps its own, so the old tab layout still works until the shell retires it.
 */
export default function VolumeTab({ meta, state, onChange }: {
  meta: Meta;
  state?: Partial<RecordState>;
  onChange?: (patch: Partial<RecordState>) => void;
}) {
  const x = useTx();
  const route = useRoute();
  const [local, setLocal] = useState<Partial<RecordState>>({});
  const s = validRecord(meta, state ?? local);
  const set = onChange ?? ((p: Partial<RecordState>) => setLocal((o) => ({ ...o, ...p })));
  const { grain, key, supply, approach, origin } = s;
  const modes = meta.supply_by_grain?.[grain] ?? ['actual'];
  const oi = Math.max(meta.origins.indexOf(origin), 0);

  const q = { origin, grain, key, supply, approach };
  const replay = useApi(() => api.replay(q), [origin, grain, key, supply, approach]);
  // The explanation's sentences are written by the server: useApi passes the language
  // through the client and refetches when it changes.
  const why = useApi(() => api.explain(q), [origin, grain, key, supply, approach]);
  const board = useApi(() => api.leaderboard({ grain, supply, since: SINCE }), [grain, supply]);
  const hz = useApi(() => api.horizon({ grain, supply, since: SINCE }), [grain, supply]);

  const window = useMemo(() => {
    const f = replay.data?.forecast.month;
    return f?.length ? `${monthOf(f[0], x.lang)} – ${monthOf(f[f.length - 1], x.lang)}` : '';
  }, [replay.data, x.lang]);
  const forWhat = grain === 'market' ? x.t('the whole market') : segmentLabel(key, x.t);

  return (
    <>
      <p className="mk-lede">
        {x.t('Pick any month in the last three years. We wind the clock back to it, hide everything that happened afterwards, and ask the method for the next four months. Then we show what it said next to what the market actually did.')}
      </p>

      <div className="mk-controls mk-controls--record">
        <div className="mk-control-wide">
          <Field label={x.tp('Pretend it is {m}', { m: monthOf(origin, x.lang) })}
                 hint={window ? x.tp('How would we have done on {w}?', { w: window }) : x.t('Slide to pick a month.')}
                 tip={x.t('The method is shown only what was known up to this month, then asked for the next four. Those months have since happened, so its answer can be checked.')}
                 termId="origin">
            <input type="range" min={0} max={meta.origins.length - 1} value={oi}
                   aria-valuetext={monthOf(origin, x.lang)}
                   onChange={(e) => set({ origin: meta.origins[Number(e.target.value)] })} />
          </Field>
        </div>
        <Field label={x.t('Forecast for')} hint={x.t('The whole market, or one body type.')} termId="grain">
          <select value={grain === 'market' ? 'market' : key}
                  onChange={(e) => {
                    const v = e.target.value;
                    set(v === 'market' ? { grain: 'market', key: 'all' } : { grain: 'segment', key: v });
                  }}>
            {meta.grains.includes('market') && <option value="market">{x.t('Whole market')}</option>}
            {meta.grains.includes('segment') && meta.segments.map((sg) => (
              <option key={sg} value={sg}>{segmentLabel(sg, x.t)}</option>
            ))}
          </select>
        </Field>
        <Field label={x.t('Method')} hint={x.t('Only methods with test results are listed.')}>
          <select value={approach} onChange={(e) => set({ approach: e.target.value })}>
            {meta.approaches.map((a) => <option key={a} value={a}>{x.t(methodName(a))}</option>)}
          </select>
        </Field>
        {modes.length > 1 ? (
          <Field label={x.t('Cars arriving')} hint={x.t('Whether the method was told how many cars would be listed.')}
                 termId="supply_mode">
            <Segmented ariaLabel={x.t('Cars arriving')} value={supply as 'actual' | 'forecast'}
                       onChange={(v) => set({ supply: v })}
                       options={modes.map((m) => ({
                         id: m as 'actual' | 'forecast',
                         label: m === 'actual' ? x.t('we already know them') : x.t('we forecast them too'),
                       }))} />
          </Field>
        ) : (
          <p className="mk-arrivals">
            {supply === 'actual' ? x.t('Cars arriving: we already know them.') : x.t('Cars arriving: we forecast them too.')}
          </p>
        )}
      </div>

      <section className="mk-section">
        <h2><span className="mk-step">1</span> {x.t('What we would have said, and what happened')}</h2>
        <div className="mk-grid2">
          <div>
            {replay.data ? (
              <>
                <ReplayFrame r={replay.data} forWhat={forWhat} />
                <ReplayLegend />
              </>
            ) : replay.error ? <FailState what={x.t('this past forecast')} onRetry={replay.retry} error={replay.error} />
              : <LoadingState what={x.t('this past forecast')} lines={6} onRetry={replay.retry} />}
          </div>
          <div>{replay.data && <TrendCard r={replay.data} />}</div>
        </div>
        <Fold title={x.t('How we make sure the method cannot cheat')}>
          <p>
            {x.t('The panel is rebuilt as it stood at the origin: a sale dated after that '
             + 'month is treated as an open listing of unknown outcome, so the model '
             + 'cannot see its own future. That censoring is tested, not assumed — the '
             + 'panel is rebuilt from scratch at three origins and compared cell for '
             + 'cell against the slice used here.')}
          </p>
          <p>
            {x.t('Bands are the 50% and 80% intervals of 500 sampled paths, not a formula around a point forecast. Scoring uses '
             + 'CRPS and pinball loss; interval coverage is reported but never used as a '
             + 'gate, because a gate on coverage can be passed by widening the interval.')}
          </p>
        </Fold>
      </section>

      <section className="mk-section">
        <h2><span className="mk-step">2</span> {x.t('How the methods compare')}</h2>
        {board.data && board.data.length > 0 ? <Leaderboard rows={board.data} highlight={approach} since={SINCE} />
          : board.error ? <FailState what={x.t('the method comparison')} onRetry={board.retry} error={board.error} />
          : board.data ? <p className="mk-note">{x.t('No method has results at this level yet.')}</p>
          : <LoadingState what={x.t('the method comparison')} lines={5} onRetry={board.retry} />}
        <Fold title={x.t('How we score a forecast, and why not simple accuracy')}>
          <p>
            {x.t('CRPS scores the whole predicted distribution against the single number '
             + 'that happened. It rewards being right and being appropriately unsure, and '
             + 'unlike a coverage count it gets worse when you widen a distribution that '
             + 'was already right.')}
          </p>
          <p>
            {x.t('MASE and WAPE are also shown because they are easier to read. Monthly '
             + 'counts hit zero often enough that MAPE is useless here.')}
          </p>
        </Fold>
      </section>

      <section className="mk-section">
        <h2><span className="mk-step">3</span> {x.t('How it gets worse further ahead')}</h2>
        {hz.data ? <HorizonFrame d={hz.data} /> : hz.error
          ? <FailState what={x.t('the error by months ahead')} onRetry={hz.retry} error={hz.error} />
          : <LoadingState what={x.t('the error by months ahead')} lines={4} onRetry={hz.retry} />}
      </section>

      <section className="mk-section">
        <h2><span className="mk-step">4</span> {x.t('Compare two methods side by side')}</h2>
        <CompareReplays meta={meta} origin={origin} grain={grain} key_={key} supply={supply} />
      </section>

      <section className="mk-section">
        <Fold title={x.t('Paths and stock')}>
          {replay.data && (
            <>
              <p className="mk-chart-title">{x.t('Every way the next four months could go')}</p>
              <p className="mk-note">
                {x.t('The method plays the period out 500 times over. Forty of those runs are drawn here, chosen to span the full spread, and then the band they add up to.')}
              </p>
              {!!replay.data.paths?.length && <PathFan r={replay.data} />}
              <RolloutStrip r={replay.data} />
            </>
          )}
        </Fold>
        <Fold title={x.t('What pushed the number')}>
          {why.data ? <ExplainPanel e={why.data} narrateQuery={q} />
            : why.error ? <FailState what={x.t('the explanation')} onRetry={why.retry} error={why.error} />
            : <LoadingState what={x.t('the explanation')} lines={4} onRetry={why.retry} />}
        </Fold>
      </section>

      <section className="mk-section mk-rows">
        <AnswerRow label={x.t('Has the market changed?')} value={x.t('Signals')}
                   sub={x.t('The two detectors that watch for the market shifting to a new level moved to Signals.')}
                   open={() => route.go(['signals'], { sheet: 'number:regime' })} />
      </section>
      <EngineerLinks />
    </>
  );
}

/** The replay inside a ChartFrame: summary sentence above, table view and "Read this chart" below. */
function ReplayFrame({ r, forWhat }: { r: Replay; forWhat: string }) {
  const x = useTx();
  const f = r.forecast;
  const fc = f.median.reduce((a, b) => a + b, 0);
  const act = f.actual.reduce((a, b) => a + b, 0);
  const summary = x.tp('Pretending it was {m}, {method} expected about {fc} cars in {scope} over the next four months; {act} actually sold.', {
    m: monthOf(r.origin, x.lang), method: x.t(methodName(r.approach)), fc: count(fc), scope: forWhat, act: count(act),
  });
  const cols = [
    { key: 'm', label: x.t('Month') },
    { key: 'sold', label: x.t('Sold'), numeric: true },
    { key: 'mid', label: x.t('Forecast'), numeric: true },
    { key: 'lo', label: x.t('8 in 10, low end'), numeric: true },
    { key: 'hi', label: x.t('8 in 10, high end'), numeric: true },
  ];
  const rows = [
    ...r.history.month.map((m, i) => ({ m: monthOf(m, x.lang), sold: count(r.history.sold[i]), mid: '', lo: '', hi: '' })),
    ...f.month.map((m, i) => ({
      m: monthOf(m, x.lang), sold: count(f.actual[i]), mid: count(f.median[i]), lo: count(f.q10[i]), hi: count(f.q90[i]),
    })),
  ];
  return (
    <ChartFrame title={x.t('What the forecast would have said, and what happened')} summary={summary}
                table={{ cols, rows }}>
      {() => <ReplayChart r={r} framed legend={false} />}
    </ChartFrame>
  );
}

function HorizonFrame({ d }: { d: { h: number[]; series: Record<string, number[]> } }) {
  const x = useTx();
  const keys = Object.keys(d.series);
  const cols = [{ key: 'm', label: x.t('Method') },
    ...d.h.map((h) => ({ key: 'h' + h, label: x.tp('{n} mo', { n: h }), numeric: true }))];
  const rows = keys.map((k) => ({
    m: x.t(methodName(k)),
    ...Object.fromEntries(d.h.map((h, i) => ['h' + h, x.tp('about {n} cars a month', { n: count(d.series[k][i]) })])),
  }));
  return (
    <>
      <ChartFrame title={x.t('Does the forecast get worse further out?')}
                  summary={x.t('Overall error of each method, in cars a month, one to four months ahead. Lower is better.')}
                  table={{ cols, rows }}>
        {() => <HorizonChart d={d} framed legend={false} />}
      </ChartFrame>
      <HorizonNote />
    </>
  );
}

/** "For engineers" (spec 3.4): the ops dashboards are linked only from here. */
function EngineerLinks() {
  const x = useTx();
  const base = typeof location === 'undefined' ? '' : `${location.protocol}//${location.hostname}:8600`;
  return (
    <p className="mk-engineers">
      {x.t('For engineers:')}{' '}
      <a href={`${base}/`} target="_blank" rel="noreferrer">{x.t('monitor')}</a>{' · '}
      <a href={`${base}/outcomes`} target="_blank" rel="noreferrer">{x.t('outcomes')}</a>
    </p>
  );
}
