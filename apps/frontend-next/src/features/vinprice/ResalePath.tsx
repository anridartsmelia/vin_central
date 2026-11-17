import { useState } from 'react';
import type { VpTarget } from '../../api/client';
import Legend from '../../ui/Legend';
import Tooltip from '../../ui/Tooltip';
import { path as line } from '../../ui/scale';
import { monthShort, useLang, useT } from '../../lib/i18n';
import { usd, vpName } from './names';

const W = 760, H = 250, L = 64, R = 24, T = 16, B = 40;

/** A round step for a price axis that does not start at zero. */
function step(span: number): number {
  const raw = span / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
}

/**
 * The resale price month by month for six months, with the day it arrives marked.
 *
 * The axis does not start at zero: the question is how the price moves over
 * half a year, a few percent, and a zero baseline would flatten that into a
 * straight line. The bands are the champion's own quantiles at each month,
 * not a width drawn around the line.
 */
export default function ResalePath({ x }: { x: VpTarget }) {
  const t = useT();
  const { lang } = useLang();
  const [hi, setHi] = useState<number | null>(null);
  const p = x.path;
  const ch = p?.champion;
  if (!p || !ch) return null;
  const eng = p.engine && p.engine.approach !== ch.approach ? p.engine : undefined;
  const n = p.months.length;
  const all = ch.q.flatMap((r) => [r[0], r[6]]).concat(eng ? eng.median : []);
  const s = step(Math.max(...all) - Math.min(...all));
  const lo = Math.floor(Math.min(...all) / s) * s;
  const top = Math.ceil(Math.max(...all) / s) * s;
  const ticks: number[] = [];
  for (let v = lo; v <= top + 1e-9; v += s) ticks.push(v);
  const X = (i: number) => L + (i * (W - L - R)) / (n - 1);
  const Y = (v: number) => T + (H - T - B) * (1 - (v - lo) / Math.max(top - lo, 1));
  const col = (k: number) => ch.q.map((r, i) => [X(i), Y(r[k])] as [number, number]);
  const band = (a: number, b: number) =>
    line(col(b)) + ' L' + [...col(a)].reverse().map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' L') + ' Z';
  // Months from the path's first day (as_of) to a date. The arrival and the sale
  // are counted from the car's auction, which can lie before as_of, so their
  // span in months is not their place on this axis; an older answer has no
  // auction_date and falls back to the span.
  const at = (d?: { date: string; months: number; auction_date?: string }) => {
    if (!d) return null;
    const m = d.auction_date
      ? (Date.parse(d.date) - Date.parse(p.months[0])) / (30.4375 * 86400000)
      : d.months;
    return Number.isFinite(m) && m >= 0 && m <= n - 1 ? X(m) : null;
  };
  const arr = at(x.arrival);
  const sal = at(x.sale);

  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img"
           aria-label={t('Resale price over the next six months')}
           onMouseLeave={() => setHi(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
            <text x={L - 8} y={Y(v) + 3.5} textAnchor="end" fontSize="10" fill="var(--muted)">
              {usd(v)}
            </text>
          </g>
        ))}
        {p.months.map((m, i) => (
          <text key={m} x={X(i)} y={H - 20} textAnchor="middle" fontSize="9.5" fill="var(--muted)">
            {monthShort(new Date(m + 'T00:00:00'), lang)}
          </text>
        ))}
        <path d={band(1, 5)} fill="var(--s1)" opacity={0.13} />
        <path d={band(2, 4)} fill="var(--s1)" opacity={0.22} />
        <path d={line(col(3))} fill="none" stroke="var(--s1)" strokeWidth="2.2" strokeLinejoin="round" />
        {eng && (
          <path d={line(eng.median.map((v, i) => [X(i), Y(v)] as [number, number]))} fill="none"
                stroke="var(--s2)" strokeWidth="1.8" strokeDasharray="5 3" />
        )}
        {arr != null && (
          <g>
            <line x1={arr} x2={arr} y1={T} y2={H - B} stroke="var(--line-strong)" strokeDasharray="4 3" />
            <text x={arr + 4} y={T + 9} fontSize="9.5" fill="var(--muted)">{t('arrives')}</text>
          </g>
        )}
        {sal != null && (
          <g>
            <line x1={sal} x2={sal} y1={T} y2={H - B} stroke="var(--s1)" strokeDasharray="2 2" />
            <text x={sal - 4} y={T + 9} fontSize="9.5" fill="var(--s1)" textAnchor="end">{t('expected sale')}</text>
          </g>
        )}
        {p.months.map((m, i) => (
          <rect key={m} x={X(i) - (W - L - R) / (2 * (n - 1))} y={T} width={(W - L - R) / (n - 1)}
                height={H - T - B} fill="transparent" onMouseEnter={() => setHi(i)} />
        ))}
        {hi !== null && (
          <>
            <circle cx={X(hi)} cy={Y(ch.q[hi][3])} r={4} fill="var(--s1)" stroke="var(--panel)" strokeWidth="1.5" />
            <Tooltip x={X(hi)} y={Y(ch.q[hi][3])} w={W} width={196}
                     title={monthShort(new Date(p.months[hi] + 'T00:00:00'), lang)}
                     rows={[
                       { label: t('most likely'), value: usd(ch.q[hi][3]), color: 'var(--s1)' },
                       { label: t('half of outcomes'), value: `${usd(ch.q[hi][2])} – ${usd(ch.q[hi][4])}` },
                       ...(eng ? [{ label: t('price formula alone'), value: usd(eng.median[hi]), color: 'var(--s2)' }] : []),
                     ]} />
          </>
        )}
      </svg>
      <Legend
        items={[
          { mark: 'line', color: 'var(--s1)', label: vpName(ch.approach),
            hint: 'the most likely price in each month' },
          { mark: 'band', color: 'var(--s1)', label: 'Likely range',
            hint: 'half of outcomes land in here' },
          { mark: 'bandLight', color: 'var(--s1)', label: 'Wider range',
            hint: '8 in 10 outcomes land in here' },
          ...(eng ? [{ mark: 'dashed' as const, color: 'var(--s2)', label: 'Price formula',
                       hint: p.engine_is_hedonic_fallback
                         ? 'too few sales of this model for the price formula; this is the regression it falls back to'
                         : 'the price formula alone, for comparison' }] : []),
          { mark: 'divider', color: 'var(--line-strong)', label: 'Arrives in Rustavi',
            hint: x.sale ? 'information only' : 'the date the deal below prices the car at' },
          ...(x.sale ? [{ mark: 'divider' as const, color: 'var(--s1)', label: 'Expected sale',
                          hint: 'the date the bid and the deal below price the car at' }] : []),
        ]}
      />
    </>
  );
}
