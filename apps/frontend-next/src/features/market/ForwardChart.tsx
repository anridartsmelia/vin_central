import { useMemo } from 'react';
import type { Forward } from '../../api/client';
import { count, month as monthOf } from '../../kit/fmt';
import { useTx } from '../../kit/i18n';
import type { T } from '../../kit/i18n';
import { useRegisterScreens } from '../../kit/explain/context';
import type { ScreenDef } from '../../kit/explain/context';
import ChartFrame from '../../kit/ui/ChartFrame';
import Legend from '../../ui/Legend';
import { area, nice, path } from '../../ui/scale';
import { monthLabel } from '../../lib/words';
import { perMonth } from './forward';

/** Months of history drawn before the forecast (spec 4.11: "solid for the past 12 months"). */
export const HISTORY_MONTHS = 12;
const H = 260, L = 44, R = 16, T = 24, B = 34;
const FS = 12;

/**
 * The forward chart (spec 4.11, 7): sales so far as a solid line, the next months as a
 * dashed most-likely line inside the soft 8-in-10 band, and "today" as a solid labelled
 * rule. Drawn at the frame's measured width so its text stays at 12px. One sentence above
 * it says what it shows; "Read as a table" and "Read this chart" sit below it.
 */
export default function ForwardChart({ f, scope, tourId }: { f: Forward; scope: string; tourId?: string }) {
  const x = useTx();
  useRegisterScreens(useReadChart(x));
  const hm = f.history_months.slice(-HISTORY_MONTHS);
  const hs = f.history_sold.slice(-HISTORY_MONTHS);
  const n = f.months.length;
  const summary = x.tp('Sales in {scope}: {last} cars in {lastMonth}. Most likely about {n} a month from {from} to {to}.', {
    scope, last: count(hs[hs.length - 1] ?? 0), lastMonth: monthOf(hm[hm.length - 1] ?? '', x.lang),
    n: count(perMonth(f)), from: monthOf(f.months[0], x.lang), to: monthOf(f.months[n - 1], x.lang),
  });
  const cols = [
    { key: 'm', label: x.t('Month') },
    { key: 'sold', label: x.t('Sold'), numeric: true },
    { key: 'mid', label: x.t('Most likely'), numeric: true },
    { key: 'lo', label: x.t('8 in 10, low end'), numeric: true },
    { key: 'hi', label: x.t('8 in 10, high end'), numeric: true },
  ];
  const rows = [
    ...hm.map((m, i) => ({ m: monthOf(m, x.lang), sold: count(hs[i]), mid: '', lo: '', hi: '' })),
    ...f.months.map((m, i) => ({ m: monthOf(m, x.lang), sold: '', mid: count(f.median[i]), lo: count(f.q10[i]), hi: count(f.q90[i]) })),
  ];
  return (
    <>
      <ChartFrame title={x.tp('Sales: the last {h} months and the next {n}', { h: hm.length, n })}
                  summary={summary} table={{ cols, rows }} readCard="read_forecast_chart" tourId={tourId}>
        {(w) => <Chart f={f} hm={hm} hs={hs} width={w} />}
      </ChartFrame>
      <Legend
        items={[
          { mark: 'line', color: 'var(--ink2)', label: 'Sales so far', hint: 'cars that actually sold, from our own records' },
          { mark: 'dashed', color: 'var(--s1)', label: 'Most likely', hint: 'the middle of all the simulated futures, month by month' },
          { mark: 'band', color: 'var(--s1)', label: '8 in 10', hint: '8 in 10 of the simulated futures land inside this band' },
        ]}
      />
    </>
  );
}

function Chart({ f, hm, hs, width }: { f: Forward; hm: string[]; hs: number[]; width: number }) {
  const x = useTx();
  const W = Math.max(width, 280);
  const labels = [...hm, ...f.months];
  const N = labels.length;
  const o = hm.length;
  const maxV = Math.max(...hs, ...f.q90, 1);
  const ticks = nice(maxV);
  const top = ticks[ticks.length - 1];
  const X = (i: number) => L + (i * (W - L - R)) / Math.max(N - 1, 1);
  const Y = (v: number) => T + (H - T - B) * (1 - v / top);
  const fi = f.months.map((_, i) => o + i);
  const hist: [number, number][] = hs.map((v, i) => [X(i), Y(v)]);
  const med: [number, number][] = fi.map((i, j) => [X(i), Y(f.median[j])]);
  const bridge = hist.length ? [hist[hist.length - 1]] : [];
  const band = area(fi.map((i, j) => [X(i), Y(f.q90[j])]), fi.map((i, j) => [X(i), Y(f.q10[j])]));
  const todayX = o > 0 ? (X(o - 1) + X(o)) / 2 : L;
  const every = Math.max(1, Math.ceil((N * 56) / Math.max(W - L - R, 1)));
  const today = x.t('today');
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="var(--line)" />
          <text x={L - 6} y={Y(t) + 4} textAnchor="end" fontSize={FS} fill="var(--muted)">{count(t)}</text>
        </g>
      ))}
      <text x={L} y={12} fontSize={FS} fill="var(--muted)">{x.t('cars sold per month')}</text>
      {labels.map((m, i) => i % every === 0 && (
        <text key={m} x={X(i)} y={H - 12} textAnchor="middle" fontSize={FS} fill="var(--muted)">{monthLabel(m, x.lang)}</text>
      ))}
      <path d={band} fill="var(--s1)" opacity="0.16" />
      <line x1={todayX} x2={todayX} y1={T} y2={H - B} stroke="var(--ink2)" strokeWidth="1.5" />
      <text x={todayX + 5} y={T + 12} fontSize={FS} fill="var(--ink2)">{today}</text>
      <path d={path(hist)} fill="none" stroke="var(--ink2)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <path d={path([...bridge, ...med])} fill="none" stroke="var(--s1)" strokeWidth="2.2" strokeDasharray="5 3"
            strokeLinejoin="round" strokeLinecap="round" />
      {med.map((pt, i) => <circle key={i} cx={pt[0]} cy={pt[1]} r="3" fill="var(--s1)" />)}
    </svg>
  );
}

/** "Read this chart" (a screen sheet), registered by the chart itself. */
function useReadChart(x: T): Record<string, ScreenDef> {
  return useMemo(() => ({
    read_forecast_chart: {
      title: x.t('How to read the forecast chart'),
      render: () => (
        <div className="mk-read">
          <p>{x.t('The solid grey line is cars that actually sold, month by month, from our own records.')}</p>
          <p>{x.t('The upright line marked “today” is where the data ends. Everything to its right is a forecast.')}</p>
          <p>{x.t('The dashed blue line is the most likely figure for each month: the middle of all the simulated futures.')}</p>
          <p>{x.t('The soft blue band is where 8 in 10 of the simulated futures land. A wide band means the forecast is unsure, not that sales will swing that much.')}</p>
          <p>{x.t('In testing, these bands were often too narrow: the sheet behind each number says how often real months landed inside them.')}</p>
        </div>
      ),
    },
  }), [x]);
}
