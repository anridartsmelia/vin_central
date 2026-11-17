import { useCallback, useState } from 'react';

/**
 * Which point of a chart the pointer is nearest, in the chart's own units.
 *
 * Charts here are hand-written SVG with a `viewBox`, so the browser scales them
 * to whatever width the card is. A mouse event arrives in CSS pixels and the
 * chart thinks in viewBox units, and the two are only equal by accident. This
 * converts once, in one place, rather than in every chart with a slightly
 * different arithmetic error.
 *
 * Returns an index rather than a value: the caller knows what its own series
 * are, and handing it a pre-chosen number would mean guessing which of the four
 * things it drew the reader was pointing at.
 */
export interface Hover {
  /** Nearest index, or null when the pointer is away. */
  i: number | null;
  /** Pointer position in viewBox units, for placing the tooltip. */
  x: number;
  y: number;
  onMove: (e: React.MouseEvent<SVGSVGElement>) => void;
  onLeave: () => void;
}

export function useHover(count: number, xOf: (i: number) => number): Hover {
  const [i, setI] = useState<number | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  const onMove = useCallback((e: React.MouseEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    if (!rect.width || !rect.height || !count) return;
    const x = ((e.clientX - rect.left) / rect.width) * (vb.width || rect.width);
    const y = ((e.clientY - rect.top) / rect.height) * (vb.height || rect.height);

    // Updated straight from the event. An earlier version coalesced this into
    // requestAnimationFrame, which was complexity bought against a performance
    // problem nobody had measured — React 18 batches these anyway and the loop
    // below is a few dozen subtractions. It also made the tooltip untestable on
    // a backgrounded page, where rAF never fires at all.
    let best = 0, bestD = Infinity;
    for (let k = 0; k < count; k++) {
      const d = Math.abs(xOf(k) - x);
      if (d < bestD) { bestD = d; best = k; }
    }
    setI(best);
    setPos({ x, y });
  }, [count, xOf]);

  const onLeave = useCallback(() => setI(null), []);

  return { i, x: pos.x, y: pos.y, onMove, onLeave };
}
