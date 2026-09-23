import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { glossary, type GlossaryKey } from '../lib/glossary';
import { useLang } from './lang';

/**
 * A word of trade jargon, with its meaning one hover or tap away.
 *
 * The underline is the device: a dotted rule in the accent that says "there is
 * more here" without shouting. It is the only decoration in the interface
 * allowed to appear mid-sentence, and it borrows the accent rather than
 * inventing a colour — the promise is the same one a button makes.
 *
 * Deliberately not a `title` attribute. Those never appear on touch, take a
 * second to show, cannot hold two languages, and are invisible to anyone
 * navigating by keyboard.
 */
export function Term({
  k,
  children,
}: {
  k: GlossaryKey;
  /** The words as they appear in the sentence. Omit to use the glossary term. */
  children?: React.ReactNode;
}) {
  const { lang } = useLang();
  const { term, body } = glossary(k, lang);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; flip: boolean } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const id = useId();

  // Fixed and portalled: these sit inside tables and drawers that scroll and
  // clip, and a definition that is cut in half is worse than none.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      const w = bubble.current?.offsetWidth ?? 280;
      const h = bubble.current?.offsetHeight ?? 90;
      const flip = a.bottom + h + 10 > window.innerHeight;
      setPos({
        top: flip ? a.top - h - 8 : a.bottom + 8,
        left: Math.min(Math.max(8, a.left - 8), Math.max(8, window.innerWidth - w - 8)),
        flip,
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || bubble.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Swallow it: a definition should close without also closing the report
      // it was opened from.
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`term ${open ? 'on' : ''}`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={(e) => {
          // Let the pointer travel into the bubble without it vanishing.
          const to = e.relatedTarget as Node | null;
          if (!to || !bubble.current?.contains(to)) setOpen(false);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        {children ?? term}
      </button>
      {open &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            ref={bubble}
            className={`termbubble ${pos?.flip ? 'above' : ''}`}
            style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
            onMouseLeave={() => setOpen(false)}
          >
            <b>{term}</b>
            <p>{body}</p>
          </div>,
          document.body,
        )}
    </>
  );
}
