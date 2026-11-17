import { useCallback, useEffect, useState } from 'react';
import { useOverlay } from './useOverlay';
import { Close, Chevron, ZoomIn, ZoomOut } from './icons';
import RemoteImg from '../../../kit/ui/RemoteImg';

/** Full-screen image viewer with zoom + prev/next. */
export function Lightbox({
  images,
  index,
  onClose,
}: {
  images: string[];
  index: number;
  onClose: () => void;
}) {
  const [i, setI] = useState(index);
  const [zoom, setZoom] = useState(1);

  const prev = useCallback(() => { setI((n) => (n - 1 + images.length) % images.length); setZoom(1); }, [images.length]);
  const next = useCallback(() => { setI((n) => (n + 1) % images.length); setZoom(1); }, [images.length]);

  // Escape closes only this layer — the report underneath stays open.
  useOverlay(onClose);

  // Arrows and zoom are this overlay's own keys and do not stack.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, z + 0.5));
      else if (e.key === '-') setZoom((z) => Math.max(1, z - 0.5));
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [prev, next]);

  const many = images.length > 1;

  return (
    <div className="lb" onClick={onClose}>
      <div className="lb-bar" onClick={(e) => e.stopPropagation()}>
        <span className="lb-count">{i + 1} / {images.length}</span>
        <div className="lb-tools">
          <button className="lb-btn" onClick={() => setZoom((z) => Math.max(1, z - 0.5))} aria-label="Zoom out"><ZoomOut size={18} /></button>
          <span className="lb-zoom">{Math.round(zoom * 100)}%</span>
          <button className="lb-btn" onClick={() => setZoom((z) => Math.min(4, z + 0.5))} aria-label="Zoom in"><ZoomIn size={18} /></button>
          <button className="lb-btn" onClick={onClose} aria-label="Close"><Close size={18} /></button>
        </div>
      </div>

      {many && (
        <button className="lb-nav left" onClick={(e) => { e.stopPropagation(); prev(); }} aria-label={"Previous"}>
          <span style={{ transform: 'rotate(180deg)', display: 'grid' }}><Chevron size={26} /></span>
        </button>
      )}

      <div className="lb-stage" onClick={(e) => e.stopPropagation()}>
        <RemoteImg
          src={images[i]}
          alt=""
          className="lb-img"
          loading="eager"
          style={{ transform: `scale(${zoom})`, cursor: zoom > 1 ? 'zoom-out' : 'zoom-in' }}
          onClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
        />
      </div>

      {many && (
        <button className="lb-nav right" onClick={(e) => { e.stopPropagation(); next(); }} aria-label="Next">
          <Chevron size={26} />
        </button>
      )}
    </div>
  );
}
