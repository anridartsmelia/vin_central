import type { Replay } from '../api/client';
import Legend from './Legend';
import Tooltip from './Tooltip';
import { useHover } from './useHover';
import { area, nice, path } from './scale';
import { count } from '../kit/fmt';
import { useLang, useT } from '../kit/i18n';
import { useWidth } from '../kit/ui/useWidth';
import { monthLabel } from '../lib/words';

const H = 300, L = 44, R = 16, T = 22, B = 40;
/** Chart text is never under 12px (spec 7): the chart is drawn at its real width. */
const FS = 12;
/** Rough width of one character at 12px, for deciding which labels fit. */
const CH = 7;

/** A signed count with a true minus: "+12" / "−40". */
const signed = (v: number) => (Math.round(v) > 0 ? '+' : '') + count(v);

/**
 * History, then the forecast fan, then what actually happened.
 *
 * The divider is the forecast date: everything left of it is what the method could see.
 * History is joined to the first forecast point so the eye reads the calendar
 * advancing rather than the method jumping.
 *
 * Drawn at the width of its container (ResizeObserver), not inside a fixed viewBox: a
 * 760-wide viewBox on a 375px phone shrank its labels to under 6px. `framed` hides the
 * SVG from screen readers when a ChartFrame already carries the summary as role="img".
 */
export default function ReplayChart({ r, framed = false, legend = true }: {
  r: Replay; framed?: boolean; legend?: boolean;
}) {
  const t = useT();
  const { lang } = useLang();
  const [ref, w] = useWidth<HTMLDivElement>();
  const W = Math.max(w, 280);
  const hx = r.history.month, hy = r.history.sold;
  const fx = r.forecast.month;
  const n = hx.length + fx.length;

  const maxV = Math.max(...hy, ...r.forecast.q90, ...r.forecast.actual, 1);
  const ticks = nice(maxV);
  const top = ticks[ticks.length - 1];
  const X = (i: number) => L + (i * (W - L - R)) / Math.max(n - 1, 1);
  const Y = (v: number) => T + (H - T - B) * (1 - v / top);
  const hov = useHover(n, X);

  if (!n) return null;

  const hp: [number, number][] = hy.map((v, i) => [X(i), Y(v)]);
  const o = hx.length;
  const fi = fx.map((_, i) => o + i);
  const med: [number, number][] = fi.map((i, j) => [X(i), Y(r.forecast.median[j])]);
  const act: [number, number][] = fi.map((i, j) => [X(i), Y(r.forecast.actual[j])]);
  const band = (lo: number[], hi: number[]): string =>
    area(fi.map((i, j) => [X(i), Y(hi[j])]), fi.map((i, j) => [X(i), Y(lo[j])]));
  const bridge = hp.length ? [hp[hp.length - 1]] : [];
  const originX = hp.length ? (X(o - 1) + X(o)) / 2 : L;

  const labels = [...hx, ...fx];
  // One month label per ~56px, so labels never collide at phone width.
  const every = Math.max(1, Math.ceil((n * 56) / Math.max(W - L - R, 1)));

  const hi = hov.i;
  const inForecast = hi !== null && hi >= o;
  const j = inForecast ? hi - o : -1;
  const madeHere = t('forecast made here');
  const couldSee = t('what the method could see');
  const showRight = W - R - originX > madeHere.length * CH + 8;
  const showLeft = originX - L > couldSee.length * CH + 8;

  return (
    <>
      <div ref={ref} className="mk-chart">
        {w > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}
               role={framed ? undefined : 'img'} aria-hidden={framed || undefined}
               aria-label={framed ? undefined : t('Forecast against what actually sold')}
               onMouseMove={hov.onMove} onMouseLeave={hov.onLeave}>
            {ticks.map((tv) => (
              <g key={tv}>
                <line x1={L} x2={W - R} y1={Y(tv)} y2={Y(tv)} stroke="var(--line)" strokeWidth="1" />
                <text x={L - 6} y={Y(tv) + 4} textAnchor="end" fontSize={FS} fill="var(--muted)">{count(tv)}</text>
              </g>
            ))}
            {/* Axis title above the axis, not rotated: rotated 12px Georgian is unreadable. */}
            <text x={L} y={12} fontSize={FS} fill="var(--muted)">{t('cars sold per month')}</text>
            {labels.map((m, i) => i % every === 0 && (
              <text key={m + i} x={X(i)} y={H - 18} textAnchor="middle" fontSize={FS} fill="var(--muted)">
                {monthLabel(m, lang)}
              </text>
            ))}

            <path d={band(r.forecast.q10, r.forecast.q90)} fill="var(--s1)" opacity="0.13" />
            <path d={band(r.forecast.q25, r.forecast.q75)} fill="var(--s1)" opacity="0.22" />

            <line x1={originX} x2={originX} y1={T} y2={H - B} stroke="var(--line-strong)" strokeWidth="1.2" strokeDasharray="3 3" />
            {showRight && <text x={originX + 5} y={T + 12} fontSize={FS} fill="var(--muted)">{madeHere}</text>}
            {showLeft && (
              <text x={originX - 5} y={T + 12} textAnchor="end" fontSize={FS} fill="var(--muted)">{couldSee}</text>
            )}

            <path d={path(hp)} fill="none" stroke="var(--ink2)" strokeWidth="1.8"
                  strokeLinejoin="round" strokeLinecap="round" />
            {/* Forecasts dashed, actual values solid (spec 7); the dashes match the legend swatch. */}
            <path d={path([...bridge, ...med])} fill="none" stroke="var(--s1)" strokeWidth="2.1"
                  strokeDasharray="5 3" strokeLinejoin="round" strokeLinecap="round" />
            <path d={path([...bridge, ...act])} fill="none" stroke="var(--s2)" strokeWidth="2.1"
                  strokeLinejoin="round" strokeLinecap="round" />
            {med.map((p, i) => <circle key={'m' + i} cx={p[0]} cy={p[1]} r="3.1" fill="var(--s1)" />)}
            {act.map((p, i) => <circle key={'a' + i} cx={p[0]} cy={p[1]} r="3.1" fill="var(--s2)" />)}
            {hi !== null && (
              <>
                <line x1={X(hi)} x2={X(hi)} y1={T} y2={H - B} stroke="var(--ink2)" strokeWidth="1" opacity="0.35" />
                {inForecast ? (
                  <>
                    <circle cx={X(hi)} cy={Y(r.forecast.median[j])} r="4"
                            fill="var(--s1)" stroke="var(--panel)" strokeWidth="1.5" />
                    <circle cx={X(hi)} cy={Y(r.forecast.actual[j])} r="4"
                            fill="var(--s2)" stroke="var(--panel)" strokeWidth="1.5" />
                  </>
                ) : (
                  <circle cx={X(hi)} cy={Y(hy[hi])} r="4" fill="var(--ink2)" stroke="var(--panel)" strokeWidth="1.5" />
                )}
                <Tooltip
                  x={X(hi)} y={hov.y} w={W} title={monthLabel(labels[hi], lang)} width={Math.min(230, W - 24)}
                  rows={inForecast ? [
                    { label: t('forecast'), color: 'var(--s1)', value: count(r.forecast.median[j]) },
                    { label: t('actually sold'), color: 'var(--s2)', value: count(r.forecast.actual[j]) },
                    { label: t('likely range'),
                      value: `${count(r.forecast.q25[j])} – ${count(r.forecast.q75[j])}` },
                    // Signed the way a reader expects: positive means the market
                    // beat the forecast, negative means it fell short.
                    { label: t('market minus forecast'),
                      value: signed(r.forecast.actual[j] - r.forecast.median[j]) },
                  ] : [
                    { label: t('sold'), color: 'var(--ink2)', value: count(hy[hi]) },
                    { label: '', value: t('before the forecast') },
                  ]}
                />
              </>
            )}
          </svg>
        )}
      </div>
      {legend && <ReplayLegend />}
    </>
  );
}

/** The replay chart's key, for callers that draw the chart inside a ChartFrame (role="img"). */
export function ReplayLegend() {
  return (
        <Legend
          items={[
            { mark: 'line', color: 'var(--ink2)', label: 'Sales so far',
              hint: 'what actually happened before the forecast was made' },
            { mark: 'dashed', color: 'var(--s1)', label: 'Forecast',
              hint: 'the method’s most likely figure for each month' },
            { mark: 'line', color: 'var(--s2)', label: 'What really happened',
              hint: 'the months after the forecast, for comparison' },
            { mark: 'band', color: 'var(--s1)', label: 'Likely range',
              hint: '1 month in 2 lands inside this' },
            { mark: 'bandLight', color: 'var(--s1)', label: 'Wider range',
              hint: '8 months in 10 should land inside this' },
            { mark: 'divider', color: 'var(--line-strong)', label: 'Forecast made here',
              hint: 'the method saw nothing to the right of this line' },
          ]}
          note="This is a test on the past: we stopped the method at the line, asked it for the next four months, then checked it against what the market actually did. The closer the blue and orange lines sit, the better it did."
        />
  );
}
