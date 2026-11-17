import type { Series } from '../api/client';
import { useTx } from '../lib/i18n';
import { month as fmtMonth, pct } from '../kit/fmt';
import ChartFrame from '../kit/ui/ChartFrame';
import Legend from './Legend';
import { path } from './scale';

/* i18n:keys */
const STATE_WORD: Record<string, string> = { quiet: 'no alert', alert: 'alert', confirmed: 'confirmed' };
/* i18n:end */

const NOTE = 'The lower track is the reason this is not just a line going down. One bad month proves nothing, so the detector adds up small deviations until they amount to a case. That is what lets it catch a slow shift no single month would flag — and also why it is late rather than instant.';

/**
 * The series above, the evidence accumulating below.
 *
 * Shading the months a detector fired shows *that* it fired. It does not show the thing a
 * reader needs to judge it: that a CUSUM accumulates small deviations and crosses a line,
 * which is why it catches a level shift no single month would flag, and why it lags. The
 * lower track is the statistic itself against its two thresholds, so "caught it six months
 * later" is visible rather than asserted.
 *
 * Since the redesign (WP6; spec 4.14, 7): drawn at the measured container width through
 * ChartFrame, not a fixed 1120-wide viewBox (which shrank its text under 3px at 375px). All
 * text is 12px or more, months are in the reader's language, the rise and fall lines are
 * named at their ends (not colour alone), and "Read as a table" lists every month.
 *
 * `readCard` names the screen sheet behind "Read this chart"; the page registers it
 * (Signals: 'read_detector_chart'). Without one, the legend keeps its explanatory note.
 * `unfinished` marks the latest month as not over yet: drawn hollow, flagged in the table.
 */
export default function DetectorStrip({ s, title, note, breakAt, readCard, unfinished }: {
  s: Series; title: string; note: string; breakAt?: string;
  readCard?: string; unfinished?: string | null;
}) {
  const x = useTx();
  const n = s.month.length;
  const lastUnfinished = !!unfinished && n > 0 && s.month[n - 1] === unfinished;
  const evid = (v: number | undefined) => (v == null ? '' : (Math.round(v * 10) / 10).toFixed(1));
  const rows = s.month.map((m, i) => ({
    month: fmtMonth(m, x.lang) + (lastUnfinished && i === n - 1 ? ` (${x.t('not over yet')})` : ''),
    value: s.value[i] == null ? x.t('not available') : pct(s.value[i] as number),
    state: x.t(STATE_WORD[s.state[i]] ?? s.state[i]),
    up: evid(s.s_up?.[i]),
    down: evid(s.s_down?.[i]),
  }));
  const cols = [
    { key: 'month', label: x.t('month') },
    { key: 'value', label: x.t('share'), numeric: true },
    { key: 'state', label: x.t('detector') },
    { key: 'up', label: x.t('Case for a rise'), numeric: true },
    { key: 'down', label: x.t('Case for a fall'), numeric: true },
  ];

  return (
    <div className="detector-strip">
      <ChartFrame title={x.t(title)} summary={x.t(note)} table={{ cols, rows }} readCard={readCard}>
        {(w) => <Strip s={s} w={w} breakAt={breakAt} lastUnfinished={lastUnfinished} />}
      </ChartFrame>
      <Legend
        items={[
          { mark: 'line', color: 'var(--s3)', label: 'Case for a rise' },
          { mark: 'line', color: 'var(--s5)', label: 'Case for a fall' },
          { mark: 'dashed', color: 'var(--s4)', label: 'Alert line', hint: 'enough evidence to suspect a shift' },
          { mark: 'dashed', color: 'var(--s5)', label: 'Confirmed line', hint: 'enough to be confident' },
        ]}
        note={readCard ? undefined : NOTE}
      />
    </div>
  );
}

const FS = 12;   // the smallest text on any chart (spec 7)

function Strip({ s, w, breakAt, lastUnfinished }: {
  s: Series; w: number; breakAt?: string; lastUnfinished: boolean;
}) {
  const x = useTx();
  const n = s.month.length;
  const H = 236, L = 44, R = 46, T = 10, B = 24;
  const SPLIT = 0.56;
  const topH = (H - T - B) * SPLIT;
  const botY0 = T + topH + 26;
  const botH = H - B - botY0;

  const vals = s.value.map((v) => (v == null ? null : v * 100));
  const vMax = Math.max(...vals.map((v) => v ?? 0), 1) * 1.08;
  const hAlert = s.h_alert ?? 3;
  const hConfirm = s.h_confirm ?? 5;
  const sMax = Math.max(hConfirm * 1.25, ...(s.s_up ?? [0]), ...(s.s_down ?? [0]));

  const X = (i: number) => L + (i * (w - L - R)) / Math.max(n - 1, 1);
  const Yv = (v: number) => T + topH * (1 - v / vMax);
  const Ys = (v: number) => botY0 + botH * (1 - Math.min(v, sMax) / sMax);
  const step = (w - L - R) / Math.max(n - 1, 1);
  const bi = breakAt ? s.month.indexOf(breakAt) : -1;
  const maxTicks = Math.max(2, Math.floor((w - L - R) / 72));
  const every = Math.max(1, Math.ceil(n / maxTicks));

  // A missing month breaks the line instead of dropping to zero.
  const segments: [number, number][][] = [];
  let cur: [number, number][] = [];
  vals.forEach((v, i) => {
    if (v == null) { if (cur.length) segments.push(cur); cur = []; return; }
    cur.push([X(i), Yv(v)]);
  });
  if (cur.length) segments.push(cur);

  const up = s.s_up ?? [];
  const down = s.s_down ?? [];
  const lastV = vals[n - 1];

  return (
    <svg width={w} height={H} aria-hidden="true" className="detector-svg">
      {s.state.map((st, i) => st !== 'quiet' && (
        <rect key={i} x={X(i) - step / 2} y={T} width={Math.max(step, 2)} height={topH}
              fill={st === 'confirmed' ? 'var(--s5)' : 'var(--s4)'}
              opacity={st === 'confirmed' ? 0.24 : 0.16} />
      ))}
      {[0, vMax / 2, vMax].map((v) => (
        <g key={v}>
          <line x1={L} x2={w - R} y1={Yv(v)} y2={Yv(v)} stroke="var(--line)" />
          <text x={L - 6} y={Yv(v) + 4} textAnchor="end" fontSize={FS} fill="var(--muted)">
            {Math.round(v)}%
          </text>
        </g>
      ))}
      {bi >= 0 && (
        <>
          <line x1={X(bi)} x2={X(bi)} y1={T} y2={H - B} stroke="var(--ink2)"
                strokeWidth="1.2" strokeDasharray="4 3" />
          <text x={X(bi) + 5} y={T + FS} fontSize={FS} fill="var(--ink2)">{x.t('known break')}</text>
        </>
      )}
      {segments.map((seg, k) => (
        <path key={k} d={path(seg)} fill="none" stroke="var(--s1)" strokeWidth="1.8" strokeLinejoin="round" />
      ))}
      {lastUnfinished && lastV != null && (
        <circle cx={X(n - 1)} cy={Yv(lastV)} r="4" fill="var(--panel)" stroke="var(--s1)" strokeWidth="1.8" />
      )}

      {/* the evidence, accumulating */}
      <text x={L} y={botY0 - 10} fontSize={FS} fill="var(--muted)">{x.t('the case building up')}</text>
      <line x1={L} x2={w - R} y1={Ys(hAlert)} y2={Ys(hAlert)} stroke="var(--s4)" strokeWidth="1" strokeDasharray="3 3" />
      <line x1={L} x2={w - R} y1={Ys(hConfirm)} y2={Ys(hConfirm)} stroke="var(--s5)" strokeWidth="1" strokeDasharray="3 3" />
      <text x={L - 6} y={Ys(hAlert) + 4} textAnchor="end" fontSize={FS} fill="var(--warn-ink)">{hAlert}</text>
      <text x={L - 6} y={Ys(hConfirm) + 4} textAnchor="end" fontSize={FS} fill="var(--bad-ink)">{hConfirm}</text>
      <line x1={L} x2={w - R} y1={Ys(0)} y2={Ys(0)} stroke="var(--line-strong)" />
      <path d={path(down.map((v, i) => [X(i), Ys(v)]))} fill="none" stroke="var(--s5)" strokeWidth="1.6" strokeLinejoin="round" />
      <path d={path(up.map((v, i) => [X(i), Ys(v)]))} fill="none" stroke="var(--s3)" strokeWidth="1.6" strokeLinejoin="round" />
      {up.length > 0 && (
        <text x={X(up.length - 1) + 6} y={Ys(up[up.length - 1]) + 4} fontSize={FS} fill="var(--ok-ink)">{x.t('rise')}</text>
      )}
      {down.length > 0 && (
        <text x={X(down.length - 1) + 6}
              y={Ys(down[down.length - 1]) + (up.length && Math.abs(Ys(down[down.length - 1]) - Ys(up[up.length - 1])) < 14 ? 16 : 4)}
              fontSize={FS} fill="var(--bad-ink)">{x.t('fall')}</text>
      )}

      {s.month.map((m, i) => i % every === 0 && (
        <text key={m} x={X(i)} y={H - 6} textAnchor={i === 0 ? 'start' : 'middle'} fontSize={FS} fill="var(--muted)">
          {fmtMonth(m, x.lang)}
        </text>
      ))}
    </svg>
  );
}
