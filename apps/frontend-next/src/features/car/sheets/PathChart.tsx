import { date as fmtDate, parseDay, usd } from '../../../kit/fmt';
import { useTx } from '../../../kit/i18n';
import ChartFrame from '../../../kit/ui/ChartFrame';
import type { BuyView } from '../buyView';

const H = 220, T = 28, B = 30, L = 58, R = 16;

function step(span: number): number {
  const raw = span / 3;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
}

const day = (iso: string) => parseDay(iso)?.getTime() ?? NaN;

/**
 * The resale path (spec 4.6, 7 "Charts"): today to 6 months ahead, drawn at the measured
 * width so text stays at 12px. The 8-in-10 band is shaded, half of cars darker, the middle
 * line solid. "Today" and the expected sale are solid labelled rules; the sale is the
 * figure the bid uses. Arrival is marked only when it is still ahead.
 */
export default function PathChart({ v }: { v: BuyView }) {
  const x = useTx();
  const p = v.resale.path;
  const sale = v.resale.sale;
  if (p.length < 2) return null;
  const t0 = day(p[0].date), t1 = day(p[p.length - 1].date);
  const lo = Math.min(...p.map((q) => q.lo80)), hi = Math.max(...p.map((q) => q.hi80));
  const s = step(hi - lo);
  const y0 = Math.floor(lo / s) * s, y1 = Math.ceil(hi / s) * s;
  const ticks: number[] = [];
  for (let t = y0; t <= y1 + 1e-9; t += s) ticks.push(t);
  const arr = v.resale.arrival && !v.resale.arrival.past ? v.resale.arrival : null;

  const summary = sale
    ? x.tp('Most likely resale from {a} today to {b} in 6 months; when it is expected to sell, {date}, about {v}.',
           { a: usd(p[0].median), b: usd(p[p.length - 1].median), date: fmtDate(sale.date, x.lang), v: usd(sale.median) })
    : x.tp('Most likely resale from {a} today to {b} in 6 months.',
           { a: usd(p[0].median), b: usd(p[p.length - 1].median) });

  const table = {
    cols: [
      { key: 'd', label: x.t('Date') },
      { key: 'm', label: x.t('Most likely'), numeric: true },
      { key: 'r', label: x.t('8 in 10 between'), numeric: true },
    ],
    rows: p.map((q) => ({ d: fmtDate(q.date, x.lang), m: usd(q.median), r: `${usd(q.lo80)} - ${usd(q.hi80)}` })),
  };

  return (
    <ChartFrame title={x.t('Resale over the next 6 months')} summary={summary} table={table}>
      {(w) => {
        const W = Math.max(w, 280);
        const X = (ms: number) => L + ((ms - t0) / Math.max(t1 - t0, 1)) * (W - L - R);
        const Y = (val: number) => T + (H - T - B) * (1 - (val - y0) / Math.max(y1 - y0, 1));
        const pts = p.map((q) => [X(day(q.date)), q] as const);
        const line = pts.map(([px, q], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${Y(q.median).toFixed(1)}`).join(' ');
        const band = (a: 'lo80' | 'lo50', b: 'hi80' | 'hi50') =>
          pts.map(([px, q], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${Y(q[b]).toFixed(1)}`).join(' ')
          + ' ' + [...pts].reverse().map(([px, q]) => `L${px.toFixed(1)},${Y(q[a]).toFixed(1)}`).join(' ') + ' Z';
        const saleX = sale ? X(day(sale.date)) : null;
        const inRange = (px: number | null) => px != null && px >= L && px <= W - R;
        const arrX = arr ? X(day(arr.date)) : null;
        const last = p[p.length - 1];
        return (
          <svg width={W} height={H} aria-hidden="true" className="car-path">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="var(--line)" />
                <text x={L - 6} y={Y(t) + 4} textAnchor="end" fontSize="12" fill="var(--muted)">{usd(t)}</text>
              </g>
            ))}
            <path d={band('lo80', 'hi80')} fill="var(--s1)" opacity={0.12} />
            <path d={band('lo50', 'hi50')} fill="var(--s1)" opacity={0.2} />
            <path d={line} fill="none" stroke="var(--s1)" strokeWidth={2.2} strokeLinejoin="round" />
            <line x1={L} x2={L} y1={T - 8} y2={H - B} stroke="var(--ink2)" />
            <text x={L + 4} y={T - 12} fontSize="12" fill="var(--ink2)">{x.t('today')}</text>
            {inRange(arrX) && (
              <g>
                <line x1={arrX!} x2={arrX!} y1={T} y2={H - B} stroke="var(--line-strong)" strokeDasharray="4 3" />
                <text x={arrX! + 4} y={H - B - 6} fontSize="12" fill="var(--muted)">{x.t('arrives')}</text>
              </g>
            )}
            {inRange(saleX) && sale && (
              <g>
                <line x1={saleX!} x2={saleX!} y1={T - 8} y2={H - B} stroke="var(--ink)" strokeWidth={1.5} />
                <circle cx={saleX!} cy={Y(sale.median)} r={4.5} fill="var(--s1)" stroke="var(--panel)" strokeWidth={1.5} />
                <text x={saleX! > W - 140 ? saleX! - 4 : saleX! + 4} y={T - 12} fontSize="12" fontWeight={600}
                      fill="var(--ink)" textAnchor={saleX! > W - 140 ? 'end' : 'start'}>
                  {x.tp('sells {date}: {v}', { date: fmtDate(sale.date, x.lang), v: usd(sale.median) })}
                </text>
              </g>
            )}
            <text x={W - R} y={Y(last.median) - 8} fontSize="12" textAnchor="end" fill="var(--ink2)">
              {usd(last.median)}
            </text>
            <text x={L} y={H - 8} fontSize="12" fill="var(--muted)">{fmtDate(p[0].date, x.lang)}</text>
            <text x={W - R} y={H - 8} fontSize="12" textAnchor="end" fill="var(--muted)">
              {fmtDate(last.date, x.lang)}
            </text>
          </svg>
        );
      }}
    </ChartFrame>
  );
}
