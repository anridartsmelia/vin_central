import { useState } from 'react';
import { useT } from '../lib/i18n';

/**
 * A short "how is this made" note, folded away until asked for.
 *
 * Every figure on this site is the output of a decision someone made — a
 * threshold, a window, a scoring rule — and those decisions are the difference
 * between a number worth acting on and a number that looks like one. Putting
 * them one click away rather than in a document nobody opens is the point.
 */
export default function MethodNote({ title, children }:
  { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  return (
    <div className={'method' + (open ? ' open' : '')}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="chev" aria-hidden>{open ? '▾' : '▸'}</span> {t(title)}
      </button>
      {open && <div className="method-body">{children}</div>}
    </div>
  );
}
