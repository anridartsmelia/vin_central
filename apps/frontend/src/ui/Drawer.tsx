import { type ReactNode } from 'react';
import { Close } from './icons';
import { useOverlay } from './useOverlay';

export function Drawer({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  // Escape and the scroll lock are owned by the overlay stack, so a report or
  // a lightbox opened on top of this drawer takes the key first.
  useOverlay(onClose);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true">
        <div className="drawer-top">
          <div className="grow" style={{ flex: 1, minWidth: 0 }}>
            <h3>{title}</h3>
            {subtitle && <div className="vin">{subtitle}</div>}
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </>
  );
}
