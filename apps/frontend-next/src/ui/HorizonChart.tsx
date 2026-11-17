import Legend from './Legend';
import { methodShort } from '../lib/words';
import { nice, path } from './scale';
import { count } from '../kit/fmt';
import { useT, useTp } from '../kit/i18n';
import { useWidth } from '../kit/ui/useWidth';

const H = 240, L = 44, T = 28, B = 42;
const FS = 12;
const COL: Record<string, string> = {
  mixture_equal: 'var(--s1)', negbin_glm: 'var(--s3)', seasonal_naive: 'var(--s2)',
  last_value: 'var(--s4)', hazard: 'var(--muted)', mixture: 'var(--s1)',
  trailing_mean_3: 'var(--line-strong)', trailing_mean_6: 'var(--line-strong)',
};
const SHOW = ['mixture_equal', 'negbin_glm', 'seasonal_naive', 'last_value', 'hazard'];

/**
 * Overall error (cars a month) by how far ahead, one line per method, named at the line
 * end rather than in a legend. Drawn at its container's width so its text stays at 12px;
 * at phone width the line-end labels take a narrower gutter and the axis keeps its room.
 * `framed` hides the SVG from screen readers inside a ChartFrame.
 */
export default function HorizonChart({ d, framed = false, legend = true }:
  { d: { h: number[]; series: Record<string, number[]> }; framed?: boolean; legend?: boolean }) {
  const t = useT();
  const tp = useTp();
  const [ref, w] = useWidth<HTMLDivElement>();
  const W = Math.max(w, 280);
  const keys = SHOW.filter((k) => d.series[k]);
  if (!keys.length) return null;
  const names = keys.map((k) => t(methodShort(k)));
  // Room for the longest line-end name, at most 40% of the width.
  const R = Math.min(Math.max(...names.map((s) => s.length)) * 7 + 12, W * 0.4);
  const all = keys.flatMap((k) => d.series[k]);
  const ticks = nice(Math.max(...all));
  const top = ticks[ticks.length - 1];
  const X = (i: number) => L + (i * (W - L - R)) / Math.max(d.h.length - 1, 1);
  const Y = (v: number) => T + (H - T - B) * (1 - v / top);

  const ends = keys.map((k, i) => ({ k, name: names[i], y: Y(d.series[k][d.series[k].length - 1]) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 16) ends[i].y = ends[i - 1].y + 16;

  return (
    <>
      <div ref={ref} className="mk-chart">
        {w > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}
               role={framed ? undefined : 'img'} aria-hidden={framed || undefined}
               aria-label={framed ? undefined : t('How far off each method is, by months ahead')}>
            {ticks.map((tv) => (
              <g key={tv}>
                <line x1={L} x2={W - R} y1={Y(tv)} y2={Y(tv)} stroke="var(--line)" />
                <text x={L - 6} y={Y(tv) + 4} textAnchor="end" fontSize={FS} fill="var(--muted)">{count(tv)}</text>
              </g>
            ))}
            <text x={L} y={12} fontSize={FS} fill="var(--muted)">
              {t('overall error, cars a month — lower is better')}
            </text>
            {d.h.map((h, i) => (
              <text key={h} x={X(i)} y={H - 24} textAnchor="middle" fontSize={FS} fill="var(--muted)">
                {tp('{n} mo', { n: h })}
              </text>
            ))}
            <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" fontSize={FS} fill="var(--muted)">
              {t('months ahead')}
            </text>
            {keys.map((k) => (
              <path key={k} d={path(d.series[k].map((v, i) => [X(i), Y(v)]))} fill="none"
                    stroke={COL[k]} strokeWidth={k === 'mixture_equal' ? 2.3 : 1.6}
                    strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {ends.map(({ k, name, y }) => (
              <text key={k} x={W - R + 6} y={y + 4} fontSize={FS} fill="var(--ink2)"
                    fontWeight={k === 'mixture_equal' ? 700 : 500}>{name}</text>
            ))}
          </svg>
        )}
      </div>
      {legend && <HorizonNote />}
    </>
  );
}

/** The chart's reading note, for callers that draw it inside a ChartFrame. */
export function HorizonNote() {
  return (
    <Legend
      items={[]}
      note="Each line is one way of forecasting, named on the right. Lower means closer to what actually happened. The lines stay fairly flat rather than climbing: forecasting four months out is barely harder than one, because cars that do not sell this month are still on the lot next month."
    />
  );
}
