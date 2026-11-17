import { useCallback, useEffect, useRef, useState } from 'react';
import { useT, useTp } from '../i18n';
import { Chevron, Close, ZoomIn, ZoomOut } from './icons';
import { useOverlay } from './useOverlay';
import RemoteImg from './RemoteImg';

/**
 * A full-screen image viewer: zoom, previous and next. The one Lightbox for the app (it
 * replaces vin-central's ui/Lightbox.tsx; the vehicle photos and the CarFax pages use it).
 *
 * A modal dialog: it takes focus when it opens (the Close button), keeps Tab inside, closes on
 * Escape (only itself: useOverlay), and gives focus back to what opened it. Arrow keys move
 * between images, + and - zoom. `alts` describe each image for a screen reader (an empty string
 * marks one as decoration); the position "2 of 5" is announced politely.
 *
 * The images are URLs on the same origin (the session cookie authorises them: no Bearer
 * workaround, no blob fetch), so an `<img src="/api/...">` just works.
 */
export default function Lightbox({ images, alts, index = 0, onClose }: {
  images: string[];
  /** One description per image, already translated. */
  alts?: string[];
  index?: number;
  onClose: () => void;
}) {
  const t = useT();
  const tp = useTp();
  const [i, setI] = useState(Math.min(Math.max(0, index), Math.max(0, images.length - 1)));
  const [zoom, setZoom] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  const prev = useCallback(() => { setI((n) => (n - 1 + images.length) % images.length); setZoom(1); }, [images.length]);
  const next = useCallback(() => { setI((n) => (n + 1) % images.length); setZoom(1); }, [images.length]);
  const zoomIn = useCallback(() => setZoom((z) => Math.min(4, z + 0.5)), []);
  const zoomOut = useCallback(() => setZoom((z) => Math.max(1, z - 0.5)), []);

  useOverlay(onClose);

  useEffect(() => {
    opener.current = document.activeElement;
    closeBtn.current?.focus();
    return () => { (opener.current as HTMLElement | null)?.focus?.(); };
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === '+' || e.key === '=') zoomIn();
      else if (e.key === '-') zoomOut();
      else if (e.key === 'Tab' && box.current) {
        const f = box.current.querySelectorAll<HTMLElement>('button:not([disabled])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [prev, next, zoomIn, zoomOut]);

  if (!images.length) return null;
  const many = images.length > 1;

  return (
    <div className="dl-lb" role="dialog" aria-modal="true" aria-label={t('Image viewer')} ref={box} onClick={onClose}>
      <div className="dl-lb-bar" onClick={(e) => e.stopPropagation()}>
        <span className="dl-lb-count" role="status">{tp('{i} of {n}', { i: i + 1, n: images.length })}</span>
        <div className="dl-lb-tools">
          <button type="button" className="dl-iconbtn" onClick={zoomOut} disabled={zoom <= 1} aria-label={t('Zoom out')}><ZoomOut size={18} /></button>
          <span className="dl-lb-zoom" aria-hidden="true">{Math.round(zoom * 100)}%</span>
          <button type="button" className="dl-iconbtn" onClick={zoomIn} disabled={zoom >= 4} aria-label={t('Zoom in')}><ZoomIn size={18} /></button>
          <button type="button" className="dl-iconbtn" ref={closeBtn} onClick={onClose} aria-label={t('Close')}><Close size={18} /></button>
        </div>
      </div>
      {many && (
        <button type="button" className="dl-iconbtn dl-lb-nav dl-lb-nav--left" aria-label={t('Previous image')}
                onClick={(e) => { e.stopPropagation(); prev(); }}>
          <span className="dl-lb-flip"><Chevron size={26} /></span>
        </button>
      )}
      <div className="dl-lb-stage" onClick={(e) => e.stopPropagation()}>
        <RemoteImg src={images[i]} alt={alts?.[i] ?? ''} className="dl-lb-img" loading="eager"
             style={{ transform: `scale(${zoom})`, cursor: zoom > 1 ? 'zoom-out' : 'zoom-in' }}
             onClick={() => setZoom((z) => (z > 1 ? 1 : 2))} />
      </div>
      {many && (
        <button type="button" className="dl-iconbtn dl-lb-nav dl-lb-nav--right" aria-label={t('Next image')}
                onClick={(e) => { e.stopPropagation(); next(); }}>
          <Chevron size={26} />
        </button>
      )}
    </div>
  );
}
