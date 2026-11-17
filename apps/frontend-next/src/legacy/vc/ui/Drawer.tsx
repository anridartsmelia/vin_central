import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Close } from './icons';
import { useLang } from './lang';
import { useOverlay } from './useOverlay';
import './drawer.css';

/**
 * The side drawer over a list (#/car/list/<VIN>), or, with `inline`, the same panel as the body of a page.
 *
 * fefix1:
 *  - `inline` (the Facts page, #/car/vin/<VIN>/facts): no scrim, no fixed position, no Escape or scroll lock, no close
 *    button. The Facts page used to be this drawer as a modal: its full-screen scrim (z-index 40) sat over the header
 *    (30), so a click on the menu or on the page's own buttons closed the drawer and went to the car page instead.
 *  - as a dialog it is named by its title, takes focus when it opens and gives it back when it closes, and its close
 *    button is labelled in the reader's language (it was English "Close").
 */
export function Drawer({
  title,
  subtitle,
  actions,
  onClose,
  inline = false,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  /** Header actions under the title (e.g. the car's Full report link). */
  actions?: ReactNode;
  onClose: () => void;
  /** Render as the body of a page instead of a modal drawer. */
  inline?: boolean;
  children: ReactNode;
}) {
  const { ka } = useLang();
  const titleId = useId();
  const box = useRef<HTMLElement>(null);
  // Escape and the scroll lock are owned by the overlay stack, so a report or
  // a lightbox opened on top of this drawer takes the key first.
  useOverlay(onClose, !inline);

  useEffect(() => {
    if (inline) return;
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => { if (before && document.contains(before)) before.focus({ preventScroll: true }); };
  }, [inline]);

  const head = (
    <div className="drawer-top">
      <div className="grow" style={{ flex: 1, minWidth: 0 }}>
        <h3 id={titleId}>{title}</h3>
        {subtitle && <div className="vin">{subtitle}</div>}
        {actions && <div className="drawer-actions">{actions}</div>}
      </div>
      {!inline && (
        <button className="iconbtn" onClick={onClose} aria-label={ka ? 'დახურვა' : 'Close'}>
          <Close />
        </button>
      )}
    </div>
  );

  if (inline) {
    return (
      <section className="drawer drawer--inline" aria-labelledby={titleId}>
        {head}
        <div className="drawer-body">{children}</div>
      </section>
    );
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={box}>
        {head}
        <div className="drawer-body">{children}</div>
      </aside>
    </>
  );
}
