import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { Back, Close } from '../ui/icons';

const hasDialog = () =>
  typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), '
  + 'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The sheet frame (spec 5.1, 6, 10): a native <dialog> opened with showModal() (top layer,
 * inert background, Esc), falling back to role="dialog" with a manual focus trap where
 * HTMLDialogElement is missing (iOS Safari before 15.4).
 *
 * Bottom sheet under 1024px (92dvh, handle, 44px Close); 480px right drawer at 1024px and up
 * (560px in Explain mode). Slides in 180ms unless the reader asked for reduced motion.
 * Focus moves to the title on open and on every push; the provider returns it to the trigger
 * when the stack closes. Body scroll is locked while open.
 *
 * Esc closes ALL sheets (spec 5.1); Back pops one.
 */
export default function Sheet({ kind, title, breadcrumb, onBack, onClose, children }: {
  kind: 'number' | 'model' | 'term' | 'screen';
  title: string;
  /** Titles of the sheets under this one, oldest first. */
  breadcrumb: string[];
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  const dlg = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const native = hasDialog();

  // open once; lock scroll
  useEffect(() => {
    const d = dlg.current;
    if (native && d && !d.open) {
      try { d.showModal(); } catch { /* already open */ }
    }
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = prev;
      if (native && d?.open) d.close();
    };
  }, [native]);

  // focus the title on open and on every push/pop
  useEffect(() => { head.current?.focus(); }, [title]);

  // fallback: Esc and a focus trap
  useEffect(() => {
    if (native) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const f = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [native, onClose]);

  const body = (
    <div ref={box} className={`dl-sheet-box dl-sheet--${kind}`}>
      <div className="dl-sheet-handle" aria-hidden="true" />
      <div className="dl-sheet-top">
        {onBack ? (
          <button type="button" className="dl-iconbtn" onClick={onBack} aria-label={t('Back')}>
            <Back />
          </button>
        ) : <span className="dl-iconbtn-spacer" />}
        <nav className="dl-sheet-crumbs" aria-label={t('Explanation trail')}>
          {breadcrumb.length > 0 && (
            <ol>
              {breadcrumb.map((b, i) => <li key={i}>{b}</li>)}
              <li aria-current="page">{title}</li>
            </ol>
          )}
        </nav>
        <button type="button" className="dl-iconbtn dl-sheet-close" onClick={onClose}>
          <Close /> <span>{t('Close')}</span>
        </button>
      </div>
      <h2 id={titleId} ref={head} tabIndex={-1} className="dl-sheet-title">{title}</h2>
      <div className="dl-sheet-body">{children}</div>
    </div>
  );

  if (native) {
    return (
      <dialog ref={dlg} className="dl-sheet" aria-labelledby={titleId}
              onCancel={(e) => { e.preventDefault(); onClose(); }}
              onClick={(e) => { if (e.target === dlg.current) onClose(); }}>
        {body}
      </dialog>
    );
  }
  return (
    <div className="dl-sheet-fallback">
      <div className="dl-sheet-scrim" onClick={onClose} />
      <div className="dl-sheet dl-sheet--open" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        {body}
      </div>
    </div>
  );
}

/** A titled section inside a sheet. Sentence case at weight 600, never uppercase. */
export function SheetSection({ title, children, tone }: { title: string; children: ReactNode; tone?: 'warn' }) {
  return (
    <section className={'dl-sheet-sec' + (tone ? ` dl-sheet-sec--${tone}` : '')}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}
