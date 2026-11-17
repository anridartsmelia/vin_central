import type { ReactNode } from 'react';
import { useExplain } from '../explain/context';
import { LEVEL_DOTS } from '../explain/confidence';
import { useLevelWords } from '../explain/ConfidenceBadge';
import type { Level, SheetRef } from '../explain/types';
import { Chevron } from './icons';

/**
 * Everything below the verdict (spec 7): label, one value, an optional sub-line, a chevron.
 * The whole row is one button, at least 48px tall. `open` is a sheet ref or a callback
 * (e.g. navigate to a route). `value` should be plain text or a formatted string, not a
 * <Num> (a button inside a button is invalid): the row itself opens the number's sheet.
 */
export default function AnswerRow({ label, value, sub, level, open, tone = 'normal', tourId }: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  level?: Level;
  open: SheetRef | (() => void);
  tone?: 'normal' | 'muted' | 'warn';
  tourId?: string;
}) {
  const ex = useExplain();
  const w = useLevelWords();
  return (
    <button type="button" className={`dl-row dl-row--${tone}`} data-tour={tourId}
            onClick={(e) => (typeof open === 'function' ? open() : ex.open(open, e.currentTarget))}>
      <span className="dl-row-main">
        <span className="dl-row-label">{label}</span>
        {sub && <span className="dl-row-sub">{sub}</span>}
      </span>
      <span className="dl-row-value">
        {value}
        {level && (
          <span className={`dl-conf dl-conf--${level}`}>
            <span className="dl-conf-dots" aria-hidden="true">{LEVEL_DOTS[level]}</span>
            <span className="dl-sr">{w.word(level)}</span>
          </span>
        )}
      </span>
      <Chevron size={18} />
    </button>
  );
}
