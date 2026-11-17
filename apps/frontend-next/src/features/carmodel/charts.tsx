import { useTp, useT } from '../../kit/i18n';
import { DAYS_PER_MONTH, monthsNumber, usd } from '../../kit/fmt';
import type { Duration, PriceTime } from './types';

/**
 * The two time-to-sell charts, drawn at the container's real width (spec 7, "Charts"):
 * text is 12px at every width, labels sit at the line ends, no legend box. Wrap each in a
 * shared ChartFrame, which measures the width and supplies the summary, "Read as a table"
 * and the role="img" label; the <svg> itself is aria-hidden.
 */

const FS = 12;

function area(top: [number, number][], bottom: [number, number][]): string {
  const up = top.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const down = [...bottom].reverse().map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return `${up} ${down} Z`;
}

/**
 * What becomes of 100 cars like this put up for sale today, month by month: sold (green),
 * taken down (orange), still for sale (grey). The three bands always add up to 100.
 */
export function SurvivalPlot({ d, width }: { d: Duration; width: number }) {
  const t = useT();
  const tp = useTp();
  const n = d.p_sold_by.length;
  const W = Math.max(280, width);
  const H = Math.round(Math.min(260, Math.max(200, W * 0.5)));
  // Room on the right for the end labels; Georgian labels run longer.
  const R = Math.round(Math.min(150, Math.max(104, W * 0.3)));
  const L = 40, T = 12, B = 40;
  const X = (i: number) => L + (i * (W - L - R)) / Math.max(n - 1, 1);
  const Y = (v: number) => T + (H - T - B) * (1 - v);
  const pts = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => [X(i), Y(f(i))] as [number, number]);
  const zero = pts(() => 0);
  const sold = pts((i) => d.p_sold_by[i]);
  const soldWdr = pts((i) => d.p_sold_by[i] + d.p_withdrawn_by[i]);
  const top = pts(() => 1);
  const last = n - 1;
  const med = d.median_months_to_sell;
  // End labels, kept at least one line apart.
  const ys = [
    Y(d.p_sold_by[last] / 2),
    Y(d.p_sold_by[last] + d.p_withdrawn_by[last] / 2),
    Y(1 - d.p_still_listed[last] / 2),
  ];
  for (let i = 1; i < ys.length; i++) if (ys[i - 1] - ys[i] < FS + 2) ys[i] = ys[i - 1] - (FS + 2);
  const ticks = [1, 3, 6, 9, 12, 15, 18].filter((m) => m <= n && (W > 360 || m % 6 === 0 || m === 1));

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className="cm-chart">
      {[0, 0.5, 1].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={FS} fill="var(--muted)">{Math.round(v * 100)}</text>
        </g>
      ))}
      <path d={area(top, soldWdr)} fill="var(--line-strong)" opacity="0.55" />
      <path d={area(soldWdr, sold)} fill="var(--s2)" opacity="0.55" />
      <path d={area(sold, zero)} fill="var(--s3)" opacity="0.75" />
      {med != null && med >= 1 && med <= n && (
        <g>
          <line x1={X(med - 1)} x2={X(med - 1)} y1={T} y2={H - B} stroke="var(--ink)" strokeWidth="1.5" />
          <text x={X(med - 1) + 4} y={T + FS} fontSize={FS} fill="var(--ink)">
            {tp('half sold: {n} months', { n: monthsNumber(med) })}
          </text>
        </g>
      )}
      {ticks.map((m) => (
        <text key={m} x={X(m - 1)} y={H - B + FS + 6} textAnchor="middle" fontSize={FS} fill="var(--muted)">{m}</text>
      ))}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fontSize={FS} fill="var(--muted)">
        {t('months since it was put up for sale')}
      </text>
      <g fontSize={FS}>
        <text x={W - R + 6} y={ys[0] + 4} fill="var(--ink)" fontWeight="600">
          {tp('sold {n}', { n: Math.round(d.p_sold_by[last] * 100) })}
        </text>
        <text x={W - R + 6} y={ys[1] + 4} fill="var(--ink2)">
          {tp('taken down {n}', { n: Math.round(d.p_withdrawn_by[last] * 100) })}
        </text>
        <text x={W - R + 6} y={ys[2] + 4} fill="var(--ink2)">
          {tp('still for sale {n}', { n: Math.round(d.p_still_listed[last] * 100) })}
        </text>
      </g>
    </svg>
  );
}

/** Months to sell against the asking price, for one car. The marker is the model's usual ask. */
export function PriceTimePlot({ p, width }: { p: PriceTime; width: number }) {
  const t = useT();
  const W = Math.max(280, width);
  const H = Math.round(Math.min(240, Math.max(190, W * 0.45)));
  const L = 44, R = 16, T = 22, B = 44;
  const months = p.median_days.map((v) => (v == null ? null : v / DAYS_PER_MONTH));
  const vals = months.filter((v): v is number => v != null);
  const maxM = Math.max(1, ...vals) * 1.15;
  const n = p.prices.length;
  const X = (i: number) => L + (i * (W - L - R)) / Math.max(n - 1, 1);
  const Y = (v: number) => T + (H - T - B) * (1 - v / maxM);
  const at1 = p.prices.findIndex((m) => Math.abs(m - 1) < 1e-9);
  const line = months.map((v, i) => (v == null ? '' : `${i && months[i - 1] != null ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`)).join(' ');
  const step = maxM > 4 ? 2 : 1;
  const yTicks: number[] = [];
  for (let v = 0; v <= maxM; v += step) yTicks.push(v);
  // Enough price labels to read, never so many that they collide (about 70px each).
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L - R) / 70))));

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className="cm-chart">
      {yTicks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize={FS} fill="var(--muted)">{v}</text>
        </g>
      ))}
      {at1 >= 0 && (
        <g>
          <line x1={X(at1)} x2={X(at1)} y1={T} y2={H - B} stroke="var(--ink2)" strokeWidth="1.5" />
          <text x={X(at1)} y={T - 6} textAnchor="middle" fontSize={FS} fill="var(--ink)">{t('usual ask')}</text>
        </g>
      )}
      <path d={line} fill="none" stroke="var(--s2)" strokeWidth="2.5" />
      {months.map((v, i) => (v == null ? null : (
        <circle key={i} cx={X(i)} cy={Y(v)} r={i === at1 ? 5 : 3.5} fill="var(--s2)" stroke="var(--panel)" strokeWidth="1.5" />
      )))}
      {p.asking_prices.map((a, i) => ((i - Math.max(at1, 0)) % every === 0 ? (
        <text key={i} x={X(i)} y={H - B + FS + 6} textAnchor="middle" fontSize={FS} fill="var(--muted)">{usd(a)}</text>
      ) : null))}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fontSize={FS} fill="var(--muted)">
        {t('what you ask (months to sell, up the side)')}
      </text>
    </svg>
  );
}
