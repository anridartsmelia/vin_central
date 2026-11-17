import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { api } from '../../api/client';
import type { Forward, Meta, Regime } from '../../api/client';
import { buildHash } from '../../kit/route';
import type { PageTab } from '../../kit/ui';

/**
 * Calm loading for the insight pages (UX-REFACTOR 3, INSIGHTS P1).
 *
 * - forwardShared(): one /api/forward request per (grain, key) for the whole session. Identical
 *   requests share one promise (the Market page and a body-type page no longer ask twice), a
 *   result is kept for 10 minutes, and at most 3 run at once so a list of body types never
 *   fires as a burst. A failure is forgotten, so Retry asks again.
 * - useInView(): a row or section starts its own request only when it is near the screen.
 * - marketTabs(): the Market area's tabs (Signals is a tab of Market, not a menu entry).
 */
const TTL_MS = 10 * 60_000;
const MAX_PARALLEL = 3;
const cache = new Map<string, { at: number; p: Promise<Forward> }>();
let running = 0;
const queue: (() => void)[] = [];

function slot(): Promise<void> {
  if (running < MAX_PARALLEL) { running++; return Promise.resolve(); }
  return new Promise((res) => queue.push(() => { running++; res(); }));
}
function release() {
  running--;
  const next = queue.shift();
  if (next) next();
}

export function forwardShared(q: { grain: string; key: string }): Promise<Forward> {
  const k = `${q.grain}|${q.key}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.p;
  const p = slot().then(() => api.forward(q).finally(release));
  p.catch(() => { if (cache.get(k)?.p === p) cache.delete(k); });
  cache.set(k, { at: Date.now(), p });
  return p;
}

/** One shared promise per session for small, page-wide reads (meta, regime): no duplicate calls. */
function once<T>(get: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    if (!p) { const q = get(); p = q; q.catch(() => { if (p === q) p = null; }); }
    return p;
  };
}
export const metaShared = once<Meta>(() => api.meta());
export const regimeShared = once<Regime>(() => api.regime());

/** True once the element has come within `margin` of the viewport (stays true). */
export function useInView<T extends Element>(margin = '0px', armed = true): [RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    // `armed` false: the page above is still settling (a skeleton is shorter than its answer), so
    // a section that looks on screen now would not be once the answer lands. Do not count it yet.
    if (seen || !armed) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [seen, margin, armed]);
  return [ref, seen];
}

/**
 * The "Data as of" date for a PageHeader from /api/meta asof. asof is EXCLUSIVE (the day after the
 * snapshot's last day, see shell/Header.tsx), so the last day covered is the day before.
 */
export function lastDataDay(asof: string | null | undefined): string | null {
  if (!asof) return null;
  const d = new Date(`${asof.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Market / Signals / Track record are one area: the tabs on top of each (UX-REFACTOR 1). */
export function marketTabs(active: 'market' | 'signals' | 'record', t: (k: string) => string): PageTab[] {
  return [
    { id: 'market', label: t('Market'), href: buildHash('/market'), active: active === 'market' },
    { id: 'signals', label: t('Signals'), href: buildHash('/signals'), active: active === 'signals' },
    { id: 'record', label: t('Track record'), href: buildHash('/learn/record'), active: active === 'record' },
  ];
}
