import type { Replay } from '../api/client';
import Legend from './Legend';
import { nice, path } from './scale';
import { ease, useProgress } from './useAnimation';
import { count } from '../kit/fmt';
import { useLang, useT, useTp } from '../kit/i18n';
import { useWidth } from '../kit/ui/useWidth';
import { monthLabel } from '../lib/words';

const H = 250, L = 44, R = 16, T = 34, B = 36;
const FS = 12;

/**
 * The sampled futures, drawn one by one, then the band they imply.
 *
 * A fan drawn from five quantiles is a picture of five numbers. This is the
 * actual trajectories the method sampled — forty of them, spread evenly across
 * the distribution by total volume — and watching them accumulate is the only
 * way most readers come to believe the forecast is a set of futures rather than
 * a line with error bars drawn on it.
 *
 * They settle into the quantile band at the end, which is the honest
 * relationship between the two: the band is a summary of these, not a separate
 * claim. Drawn at its container's width, so its text stays at 12px.
 */
export default function PathFan({ r, framed = false }: { r: Replay; framed?: boolean }) {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const [ref, w] = useWidth<HTMLDivElement>();
  const W = Math.max(w, 280);
  const paths = r.paths ?? [];
  const f = r.forecast;
  const n = f.month.length;
  const prog = useProgress(1800, [r.origin, r.approach, r.key, r.supply]);
  const p = ease(prog);

  if (!paths.length) {
    return <p className="mk-note">{t('This run predates stored trajectories — rerun the backtest to draw the fan.')}</p>;
  }

  const maxV = Math.max(...paths.flat(), ...f.actual, 1);
  const ticks = nice(maxV);
  const top = ticks[ticks.length - 1];
  const X = (i: number) => L + (i * (W - L - R)) / Math.max(n - 1, 1);
  const Y = (v: number) => T + (H - T - B) * (1 - v / top);
  const pts = (row: number[]) => row.map((v, i) => [X(i), Y(v)] as [number, number]);

  // Paths draw in over the first two-thirds; the band fades up over the last third.
  const shown = Math.round(Math.min(p / 0.66, 1) * paths.length);
  const bandIn = Math.max(0, (p - 0.66) / 0.34);

  const band = (lo: number[], hi: number[]) =>
    path(hi.map((v, i) => [X(i), Y(v)] as [number, number]))
    + ' L' + lo.map((v, i) => [X(i), Y(v)] as [number, number]).reverse()
        .map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' L') + ' Z';

  return (
    <>
      <div ref={ref} className="mk-chart">
        {w > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}
               role={framed ? undefined : 'img'} aria-hidden={framed || undefined}
               aria-label={framed ? undefined : t('Individual possible futures and the range they imply')}>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
                <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={FS} fill="var(--muted)">{count(v)}</text>
              </g>
            ))}
            <text x={L} y={12} fontSize={FS} fill="var(--muted)">{t('cars sold per month')}</text>
            <text x={W - R} y={28} textAnchor="end" fontSize={FS} fill="var(--muted)">
              {tp('{shown} of {n} possible futures drawn', { shown, n: paths.length })}
            </text>
            {f.month.map((m, i) => (
              <text key={m} x={X(i)} y={H - 14} textAnchor="middle" fontSize={FS} fill="var(--muted)">
                {monthLabel(m, lang)}
              </text>
            ))}

            {paths.slice(0, shown).map((row, i) => (
              <path key={i} d={path(pts(row))} fill="none" stroke="var(--s1)"
                    strokeWidth="1" opacity={0.10 + 0.14 * (1 - bandIn)} strokeLinejoin="round" />
            ))}

            {bandIn > 0 && (
              <>
                <path d={band(f.q10, f.q90)} fill="var(--s1)" opacity={0.13 * bandIn} />
                <path d={band(f.q25, f.q75)} fill="var(--s1)" opacity={0.22 * bandIn} />
                <path d={path(pts(f.median))} fill="none" stroke="var(--s1)"
                      strokeWidth="2.1" opacity={bandIn} strokeLinejoin="round" />
              </>
            )}

            <path d={path(pts(f.actual))} fill="none" stroke="var(--s2)" strokeWidth="2.1"
                  opacity={Math.min(p * 1.4, 1)} strokeLinejoin="round" />
          </svg>
        )}
      </div>
      <Legend
        items={[
          { mark: 'line', color: 'var(--s1)', label: 'One possible future',
            hint: 'each faint line is one way the next four months could go' },
          { mark: 'line', color: 'var(--s1)', label: 'Middle of them all',
            hint: 'half the futures sit above this line, half below' },
          { mark: 'band', color: 'var(--s1)', label: 'Likely range',
            hint: 'where 1 month in 2 lands' },
          { mark: 'line', color: 'var(--s2)', label: 'What really happened',
            hint: 'the actual months, for comparison' },
        ]}
        note="The method does not produce one answer: it plays the next four months out hundreds of times, and each faint line is one of those runs. Where the lines spread wide, the market is genuinely hard to call; where they bunch, it is not. The shaded band is a summary of these lines, which is why making it wider cannot make the forecast better."
      />
    </>
  );
}
