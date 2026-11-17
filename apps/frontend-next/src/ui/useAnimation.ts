import { useEffect, useRef, useState } from 'react';

/**
 * Drive a 0..1 progress value over `ms`, honouring the reader's motion setting.
 *
 * Animation here is meant to show a mechanism — stock carrying forward, paths
 * fanning out — not to decorate. Someone who has asked their system for reduced
 * motion should still see the mechanism, so they get the finished state
 * immediately rather than a degraded version of the motion.
 */
export function useProgress(ms: number, deps: unknown[], enabled = true) {
  const [t, setT] = useState(1);
  const raf = useRef(0);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!enabled || reduced || ms <= 0) { setT(1); return; }
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min((now - start) / ms, 1);
      setT(p);
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    setT(0);
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return t;
}

/** Ease-out cubic: fast where the information is, slow as it settles. */
export const ease = (t: number) => 1 - Math.pow(1 - t, 3);
