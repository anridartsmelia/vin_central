import { formatValue } from '../fmt';
import type { Fmt } from '../fmt';
import { useTx } from '../i18n';

/**
 * The one on-screen range: an 8-in-10 band with a tick at the middle, labelled in words
 * "8 in 10: $A - $B" (spec 7, "Ranges"). The half and 9-in-10 ranges belong in sheets.
 * `scaleLo`/`scaleHi` let several bars share one axis.
 */
export default function RangeBar({ lo, mid, hi, fmt, label, scaleLo, scaleHi }: {
  lo: number; mid: number; hi: number; fmt: Fmt;
  /** Default: "8 in 10: {lo} - {hi}". */
  label?: string;
  scaleLo?: number; scaleHi?: number;
}) {
  const x = useTx();
  const a = scaleLo ?? lo - (hi - lo) * 0.15;
  const b = scaleHi ?? hi + (hi - lo) * 0.15;
  const span = b - a || 1;
  const p = (v: number) => `${Math.max(0, Math.min(100, ((v - a) / span) * 100))}%`;
  const text = label ?? x.tp('8 in 10: {lo} - {hi}', { lo: formatValue(lo, fmt, x), hi: formatValue(hi, fmt, x) });
  return (
    <div className="dl-range">
      <div className="dl-range-track" aria-hidden="true">
        <span className="dl-range-band" style={{ left: p(lo), width: `calc(${p(hi)} - ${p(lo)})` }} />
        <span className="dl-range-mid" style={{ left: p(mid) }} />
      </div>
      <p className="dl-range-label">{text}</p>
    </div>
  );
}
