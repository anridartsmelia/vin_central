import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, Chevron } from './icons';

/**
 * A folded section (replaces MethodNote at call sites; spec 6). A real <button> with
 * aria-expanded and aria-controls. Warnings never go in a Fold (section 13).
 */
export default function Fold({ title, count, defaultOpen = false, children }: {
  title: string; count?: number; defaultOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={'dl-fold' + (open ? ' dl-fold--open' : '')}>
      <button type="button" className="dl-fold-head" aria-expanded={open} aria-controls={id}
              onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={18} /> : <Chevron size={18} />}
        <span>{title}</span>
        {count !== undefined && <span className="dl-fold-count">{count}</span>}
      </button>
      <div id={id} className="dl-fold-body" hidden={!open}>{open && children}</div>
    </div>
  );
}
