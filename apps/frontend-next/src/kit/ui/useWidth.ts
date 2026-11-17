import { useEffect, useRef, useState } from 'react';

/**
 * Container width via ResizeObserver, so charts draw at real pixel size and text stays at
 * least 12px (spec 7, "Charts"). Returns [ref, width]; width is 0 until measured.
 */
export function useWidth<E extends HTMLElement = HTMLDivElement>(): [React.RefObject<E>, number] {
  const ref = useRef<E>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const cw = entries[0]?.contentRect.width;
      if (cw !== undefined) setW(Math.round(cw));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
