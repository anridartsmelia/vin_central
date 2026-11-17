import { cloneElement, isValidElement, useId } from 'react';
import type { ReactElement } from 'react';
import InfoTip from '../explain/InfoTip';

/**
 * Every form control sits in a Field (spec 5.2; tips-check enforces it): label over the
 * control at every width, a visible hint line, an optional InfoTip with the longer reason,
 * and an error in words. The child gets id / aria-describedby / aria-invalid wired up.
 */
export default function Field({ label, hint, tip, termId, error, children }: {
  label: string;
  /** Visible, one line: what to type or what this changes. */
  hint: string;
  /** The longer reason, in the (i) tip: e.g. "We never guess repairs: ...". */
  tip?: string;
  /** Glossary term for the (i) "More" link. */
  termId?: string;
  error?: string | null;
  children: ReactElement;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const described = [hintId, error ? errId : null].filter(Boolean).join(' ');
  const child = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id, 'aria-describedby': described, 'aria-invalid': error ? true : undefined,
      })
    : children;
  return (
    <div className={'dl-field' + (error ? ' dl-field--error' : '')}>
      <div className="dl-field-label">
        <label htmlFor={id}>{label}</label>
        {(tip || termId) && <InfoTip label={label} text={tip} termId={termId} />}
      </div>
      {child}
      <p id={hintId} className="dl-field-hint">{hint}</p>
      {error && <p id={errId} className="dl-field-error" role="alert">{error}</p>}
    </div>
  );
}
