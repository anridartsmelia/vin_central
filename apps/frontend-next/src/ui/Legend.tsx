import { useT } from '../lib/i18n';
import InfoTip from '../kit/explain/InfoTip';
/**
 * The key to a chart, in the reader's language.
 *
 * **The swatch is drawn the same way the mark is drawn.** A dashed orange line in the legend
 * is a dashed orange line in the chart, at the same width.
 *
 * **Every entry may carry a `hint`:** what the line or band is, in words someone who has never
 * met a quantile can read. Since the redesign (spec docs/ux-redesign.md 6, "Legend items
 * become InfoTips") the hint sits behind an (i) next to the label instead of running inline,
 * so a legend stays one line per item at 375px and the explanation is still one tap away.
 */
export type Mark = 'line' | 'dashed' | 'band' | 'bandLight' | 'divider' | 'fill';

export interface LegendItem {
  mark: Mark;
  /** Any CSS colour, normally a `var(--sN)` token. */
  color: string;
  label: string;
  /** Plain-language gloss, shown in the item's InfoTip. */
  hint?: string;
}

function Swatch({ mark, color }: { mark: Mark; color: string }) {
  const common = { width: 26, height: 12, 'aria-hidden': true as const,
                   style: { flex: '0 0 auto' } };
  if (mark === 'band' || mark === 'bandLight' || mark === 'fill') {
    const op = mark === 'bandLight' ? 0.13 : mark === 'band' ? 0.26 : 0.75;
    return (
      <svg {...common} viewBox="0 0 26 12">
        <rect x="1" y="2.5" width="24" height="7" rx="2" fill={color} opacity={op} />
      </svg>
    );
  }
  if (mark === 'divider') {
    return (
      <svg {...common} viewBox="0 0 26 12">
        <line x1="13" y1="1" x2="13" y2="11" stroke={color} strokeWidth="1.2"
              strokeDasharray="3 3" />
      </svg>
    );
  }
  return (
    <svg {...common} viewBox="0 0 26 12">
      <line x1="1" y1="6" x2="25" y2="6" stroke={color} strokeWidth="2.1"
            strokeLinecap="round"
            strokeDasharray={mark === 'dashed' ? '5 3' : undefined} />
    </svg>
  );
}

export default function Legend({ items, note }: { items: LegendItem[]; note?: string }) {
  const t = useT();
  return (
    <div className="chart-legend">
      <ul>
        {items.map((it) => (
          <li key={it.label}>
            <Swatch mark={it.mark} color={it.color} />
            <span className="lg-label">{t(it.label)}</span>
            {it.hint && <InfoTip label={t(it.label)} text={t(it.hint)} />}
          </li>
        ))}
      </ul>
      {note && <p className="lg-note">{t(note)}</p>}
    </div>
  );
}
