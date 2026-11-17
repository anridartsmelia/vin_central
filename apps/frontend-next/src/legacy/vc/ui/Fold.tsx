import { useId, useState, type ReactNode } from 'react';
import { Chevron } from './icons';

/**
 * A section that starts closed.
 *
 * Progressive disclosure, used with a rule: a block gets folded when it answers
 * a question the reader has not asked yet. The vehicle drawer opened with two
 * of them — how to re-fetch data, and a fourteen-row log of past fetches —
 * before it said whether the car was worth buying.
 *
 * The summary line is not decoration. A fold whose heading is the only thing
 * showing makes the reader open it to find out whether they needed to, which
 * is worse than leaving it open. `hint` must say what is inside in a few words.
 */
export function Fold({
  title,
  hint,
  icon,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  hint?: string;
  icon?: ReactNode;
  /** A count or status worth seeing without opening. */
  badge?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();

  return (
    <div className={`block fold ${open ? 'open' : ''}`}>
      <button
        type="button"
        className="fold-head"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        {icon}
        <span className="fold-title">{title}</span>
        {badge != null && <span className="fold-badge">{badge}</span>}
        {hint && <span className="fold-hint">{hint}</span>}
        <Chevron size={15} />
      </button>
      {open && (
        <div className="fold-body" id={id}>
          {children}
        </div>
      )}
    </div>
  );
}
