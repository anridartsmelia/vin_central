import type { Replay } from '../api/client';
import Legend from './Legend';
import { ease, useProgress } from './useAnimation';
import { count } from '../kit/fmt';
import { useLang, useT } from '../kit/i18n';
import { useWidth } from '../kit/ui/useWidth';
import { monthLabel } from '../lib/words';

const H = 170, L = 8, R = 8, T = 18, B = 26;
const FS = 12;

/**
 * The mechanism, animated: stock carrying forward month by month.
 *
 * This is the one thing a static chart cannot show and nobody believes from
 * prose — that the forecast is a simulation, not four independent guesses. Cars
 * that do not sell in month one are still on the lot in month two, which is why
 * an under-forecast partly corrects itself and why error does not grow with
 * horizon. Watching the carried-over block move across is the explanation.
 *
 * Its title and caption are HTML above the chart (they wrap in Georgian); the SVG holds
 * only bars and 12px numbers, drawn at the container's width. The record page shows it
 * inside a fold, so it animates only when a reader opens it (spec 7, "Motion").
 */
export default function RolloutStrip({ r, framed = false }: { r: Replay; framed?: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const [ref, w] = useWidth<HTMLDivElement>();
  const W = Math.max(w, 280);
  const f = r.forecast;
  const n = f.month.length;
  const prog = useProgress(1400, [r.origin, r.approach, r.key, r.supply]);
  const shown = ease(prog) * n;

  // Reconstruct the chain the harness walked: available = carried + listed.
  //
  // The first month is the one that cannot be reconstructed. `available[0]` is
  // the origin stock PLUS that month's new listings, and nothing downstream
  // separates them — so attributing all of it to carried-over stock drew the
  // opposite of this chart's whole point, showing a lot that was fully stocked
  // before the window began. When the run recorded `listed`, use it; when it
  // did not, leave the first month undivided rather than inventing the split.
  const known = f.listed;
  const carried: number[] = [];
  const listed: number[] = [];
  for (let i = 0; i < n; i++) {
    if (known) {
      const newly = Math.min(Math.max(known[i], 0), f.available[i]);
      listed.push(newly);
      carried.push(Math.max(f.available[i] - newly, 0));
    } else if (i === 0) {
      carried.push(f.available[0]);
      listed.push(0);
    } else {
      const prevLeft = Math.max(f.available[i - 1] - f.median[i - 1], 0);
      carried.push(Math.min(prevLeft, f.available[i]));
      listed.push(Math.max(f.available[i] - carried[i], 0));
    }
  }
  const firstMonthSplitKnown = !!known;
  const max = Math.max(...f.available, 1);
  const colW = (W - L - R) / Math.max(n, 1);
  const bw = Math.min(colW * 0.52, 78);
  const scale = (v: number) => (v / max) * (H - T - B);

  return (
    <>
      <p className="mk-chart-title">{t('Where each month\'s cars come from')}</p>
      <p className="mk-note">
        {t('Carried over + newly listed = available. What does not sell moves right.')}
        {firstMonthSplitKnown ? '' : ' ' + t('This run did not record listings, so the first month is shown undivided.')}
      </p>
      <div ref={ref} className="mk-chart">
        {w > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}
               role={framed ? undefined : 'img'} aria-hidden={framed || undefined}
               aria-label={framed ? undefined : t('How unsold stock carries into the next month')}>
            {f.month.map((m, i) => {
              const vis = Math.max(0, Math.min(1, shown - i));
              if (vis <= 0) return null;
              const x = L + i * colW + (colW - bw) / 2;
              const hc = scale(carried[i]) * vis;
              const hl = scale(listed[i]) * vis;
              const hs = scale(f.median[i]) * vis;
              const base = H - B;
              // Month 0 of a run that never recorded listings: one undivided bar,
              // dashed, rather than a solid "carried" block claiming the lot was
              // fully stocked before the window opened.
              const undivided = !firstMonthSplitKnown && i === 0;
              return (
                <g key={m}>
                  {undivided ? (
                    <rect x={x} y={base - hc} width={bw} height={hc}
                          fill="var(--s1)" opacity="0.50" rx="2"
                          stroke="var(--s1)" strokeWidth="1" strokeDasharray="3 2">
                      <title>{t('Split between carried and newly listed was not recorded for this month.')}</title>
                    </rect>
                  ) : (
                    <>
                      <rect x={x} y={base - hc} width={bw} height={hc} fill="var(--s1)" opacity="0.30" rx="2" />
                      <rect x={x} y={base - hc - hl} width={bw} height={hl} fill="var(--s1)" opacity="0.72" rx="2" />
                    </>
                  )}
                  <rect x={x + bw + 3} y={base - hs} width={Math.max(bw * 0.28, 7)} height={hs}
                        fill="var(--s2)" rx="2" />
                  <text x={x + bw / 2} y={base - hc - hl - 5} textAnchor="middle"
                        fontSize={FS} fill="var(--ink2)" opacity={vis}>
                    {count(f.available[i])}
                  </text>
                  <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize={FS} fill="var(--muted)">
                    {monthLabel(m, lang)}
                  </text>
                  {i < n - 1 && vis > 0.9 && (
                    <path d={`M${x + bw + 12},${base - 4} L${x + colW - 4},${base - 4}`}
                          stroke="var(--line-strong)" strokeWidth="1"
                          markerEnd="url(#carry)" opacity="0.8" />
                  )}
                </g>
              );
            })}
            <defs>
              <marker id="carry" markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto">
                <path d="M0,0 L5,2.5 L0,5 z" fill="var(--line-strong)" />
              </marker>
            </defs>
          </svg>
        )}
      </div>
      {/* The key lives in the HTML legend, translated and free to wrap. */}
      <Legend
        items={[
          { mark: 'band', color: 'var(--s1)', label: 'left over' },
          { mark: 'fill', color: 'var(--s1)', label: 'newly listed' },
          { mark: 'fill', color: 'var(--s2)', label: 'we expect to sell' },
        ]}
        note="This is the part people do not believe from prose: the four months are not four separate guesses. Cars that do not sell in month one are still on the lot in month two, so the bars are linked. That is why a month forecast too low partly corrects itself, and why looking four months ahead is barely harder than looking one."
      />
    </>
  );
}
