import { useT } from '../lib/i18n';

const COPY = {
  strong: { label: 'strong signal', hint: 'enough sales here to forecast monthly' },
  thin: { label: 'thin signal', hint: 'few sales a month — read the range, not the middle' },
  insufficient: {
    label: 'insufficient signal',
    hint: 'this key sells too rarely to support a monthly forecast. The number is shown for completeness; do not act on it.',
  },
} as const;

/**
 * One word that survives skimming.
 *
 * The tiering analysis found ~380 units carrying 10% of sales between them, and
 * argued they cannot support a monthly trend. That argument is worth nothing if
 * their forecasts render identically to a segment with four hundred sales a
 * month, so they do not.
 */
export default function SignalBadge({ signal }:
  { signal?: 'strong' | 'thin' | 'insufficient' }) {
  const t = useT();
  if (!signal) return null;
  const c = COPY[signal];
  return (
    <span className={'sig sig-' + signal} title={t(c.hint)}>
      <i aria-hidden /> {t(c.label)}
    </span>
  );
}
