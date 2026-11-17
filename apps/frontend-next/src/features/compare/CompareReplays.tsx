import { useState } from 'react';
import { api } from '../../api/client';
import type { Meta, Replay } from '../../api/client';
import { useTx } from '../../kit/i18n';
import { useApi } from '../../kit/useApi';
import Num from '../../kit/explain/Num';
import FailState, { Skeleton } from '../../kit/ui/FailState';
import Field from '../../kit/ui/Field';
import ReplayChart from '../../ui/ReplayChart';
import { methodName, scoreLabel } from '../../lib/words';
import { RECORD_SCORE, SCORE_FMT, scoreText } from '../market/numbers';
import type { ScoreData } from '../market/numbers';

/** CRPS gap, in cars a month, under which two methods count as level on one month. */
const LEVEL_GAP = 0.5;

/**
 * Two methods, the same month, side by side (spec 4.13: "Method A" / "Method B").
 *
 * A leaderboard says which is better on average across every tested month. It cannot
 * show how they differ: that one runs wide and calibrated while the other runs tight and
 * confident, or that they disagree only when the market turns. Averages hide the
 * disagreement, and the disagreement is what tells you which to trust.
 */
export default function CompareReplays({ meta, origin, grain, key_, supply }: {
  meta: Meta; origin: string; grain: string; key_: string; supply: string;
}) {
  const x = useTx();
  const [left, setLeft] = useState('mixture_equal');
  const [right, setRight] = useState('seasonal_naive');
  const l = meta.approaches.includes(left) ? left : meta.approaches[0];
  const r = meta.approaches.includes(right) ? right : meta.approaches[Math.min(1, meta.approaches.length - 1)];

  const a = useApi(() => api.replay({ origin, grain, key: key_, supply, approach: l }), [origin, grain, key_, supply, l]);
  const b = useApi(() => api.replay({ origin, grain, key: key_, supply, approach: r }), [origin, grain, key_, supply, r]);

  const gap = a.data && b.data ? a.data.scores.crps - b.data.scores.crps : null;

  return (
    <div className="mk-compare">
      <p className="mk-note">
        {x.t('The table above averages over every tested month. This shows one month, where two methods can disagree sharply even though their averages match.')}
      </p>
      <div className="mk-controls">
        <Field label={x.t('Method A')} hint={x.t('Drawn on the left.')}>
          <select value={l} onChange={(e) => setLeft(e.target.value)}>
            {meta.approaches.map((m) => <option key={m} value={m}>{x.t(methodName(m))}</option>)}
          </select>
        </Field>
        <Field label={x.t('Method B')} hint={x.t('Drawn on the right.')}>
          <select value={r} onChange={(e) => setRight(e.target.value)}>
            {meta.approaches.map((m) => <option key={m} value={m}>{x.t(methodName(m))}</option>)}
          </select>
        </Field>
      </div>
      {gap != null && (
        <p className="mk-gap" aria-live="polite">
          {Math.abs(gap) < LEVEL_GAP ? x.t('the two are level on this month')
            : x.tp('{m} did better on this month', { m: x.t(methodName(gap < 0 ? l : r)) })}
        </p>
      )}
      <div className="mk-grid2">
        <Side label={x.t('Method A')} id={l} res={a} origin={origin} />
        <Side label={x.t('Method B')} id={r} res={b} origin={origin} />
      </div>
    </div>
  );
}

function Side({ label, id, res, origin }: {
  label: string; id: string; origin: string;
  res: { data: Replay | null; error: string | null; retry: () => void };
}) {
  const x = useTx();
  const s = res.data?.scores;
  const cell = (metric: ScoreData['metric'], value: number | null) => {
    const d: ScoreData = { approach: id, metric, value, scope: 'month', origin, wape: s?.wape, mase: s?.mase };
    return <Num value={value} fmt={SCORE_FMT[metric]} explain={RECORD_SCORE} data={d} size="inline" display={scoreText(d, x)} />;
  };
  return (
    <div className="mk-side">
      <p className="mk-side-head">{label}: {x.t(methodName(id))}</p>
      {res.error ? <FailState what={x.t('this past forecast')} onRetry={res.retry} error={res.error} />
        : res.data ? <ReplayChart r={res.data} legend={false} /> : <Skeleton lines={5} />}
      {s && (
        <dl className="mk-scores">
          <div><dt>{scoreLabel('crps', x.t)}</dt><dd>{cell('crps', s.crps)}</dd></div>
          <div><dt>{scoreLabel('mase', x.t)}</dt><dd>{cell('mase', s.mase)}</dd></div>
          <div><dt>{scoreLabel('wape', x.t)}</dt><dd>{cell('wape', s.wape)}</dd></div>
          {res.data?.trend?.p_rising != null && (
            <div>
              <dt>{x.t('chance of rising')}</dt>
              <dd>{x.tp('{n} in 100', { n: Math.round(res.data.trend.p_rising * 100) })}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
