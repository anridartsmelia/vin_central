import { useTp, useT } from '../../lib/i18n';
import { count } from '../../kit/fmt';
import { useWidth } from '../../kit/ui/useWidth';
import { oneDecimal } from '../signals/words';

/**
 * Two bars: how many sold, and how many should have.
 *
 * The whole test is that one comparison, and a reader who sees the two lengths side by side
 * has understood it without meeting the word Poisson.
 *
 * Drawn at the measured container width (spec 7, "Charts"), so its text stays at 12px or
 * more at 375px: the old fixed 340-wide viewBox shrank the labels with the box. Labels sit
 * ABOVE each bar rather than beside it: beside meant reserving a fixed strip for text, and
 * the width that fitted "should have" clipped the Georgian. Above the bar there is no width
 * to get wrong, in any language. Both bars share one scale by construction (they count the
 * same thing, cars), which is the only reason two measures in one frame is honest here.
 * The values are printed at the bar ends, so nothing lives only in a hover readout.
 */
export default function SpeedBars({ observed, expected, refClass }: {
  observed: number; expected: number; refClass: string;
}) {
  const t = useT();
  const tp = useTp();
  const [ref, w] = useWidth<HTMLDivElement>();
  const H = 96;
  const valueRoom = 56;
  const max = Math.max(observed, expected, 1);
  const span = Math.max(w - valueRoom, 40);
  const x = (v: number) => (v / max) * span;
  const num = (v: number) => (Number.isInteger(v) ? count(v) : oneDecimal(v));

  const bar = (v: number, y: number, fill: string, label: string) => (
    <g key={label}>
      <text x={0} y={y - 6} fontSize="13" fill="var(--ink2)">{label}</text>
      <rect x={0} y={y} width={Math.max(x(v), 2)} height="18" rx="4" fill={fill} />
      <text x={Math.max(x(v), 2) + 8} y={y + 14} fontSize="14" fontWeight="650"
            fill="var(--ink)" style={{ fontVariantNumeric: 'tabular-nums' }}>{num(v)}</text>
    </g>
  );

  const summary = tp('{o} sold where {e} were expected', { o: num(observed), e: num(expected) });
  const against = tp('Compared against {cls}.', { cls: refClass });
  return (
    <figure className="sig-speed">
      <div ref={ref} role="img" aria-label={summary + ". " + against}>
        {w > 0 && (
          <svg width={w} height={H} aria-hidden="true">
            {bar(observed, 22, 'var(--s3)', t('sold'))}
            {bar(expected, 70, 'var(--line-strong)', t('should have sold'))}
          </svg>
        )}
      </div>
      <figcaption className="sig-speed-cap">{against}</figcaption>
    </figure>
  );
}
