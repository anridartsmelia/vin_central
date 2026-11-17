import { useEffect, useState } from 'react';

/**
 * Hash routing in ~100 lines, no router library (spec section 3.2).
 *
 *   #/car/vin/1G1FY6S03K4102321?repair=1500&sheet=number:max_bid
 *     path  = ['car', 'vin', '1G1FY6S03K4102321']
 *     query = repair=1500&sheet=number:max_bid
 *
 * Global query params on any route: lang, theme, sheet, explain.
 *
 * FROZEN CONTRACT (section 11.4): the route paths below and the page default exports that
 * shell/routes.tsx (WP2) maps them to. Changing one needs a WP1-maint request.
 */

export const ROUTES = {
  car: '/car',                         // features/car/CarPage.tsx (entry)
  carVin: '/car/vin/:vin',             //   CarPage, VIN mode   ?repair=&margin=&capital=&buffer=
  carModel: '/car/model/:unit',        //   CarPage, model mode ?year=&km=
  market: '/market',                   // features/market/MarketPage.tsx
  marketSegment: '/market/segment/:seg', // features/market/SegmentPage.tsx
  marketModel: '/market/model/:unit',  // features/market/SegmentPage.tsx (level = model)
  signals: '/signals',                 // features/signals/SignalsPage.tsx
  learn: '/learn',                     // features/learn/LearnPage.tsx (hub and every sub-route)
  learnMethods: '/learn/methods/:group?',
  learnMethod: '/learn/method/:id',
  learnWords: '/learn/words/:term?',
  learnTest: '/learn/test',
  learnAi: '/learn/ai',
  learnRecord: '/learn/record',        // features/market/TrackRecordPage.tsx ?level=&key=&origin=&method=&supply=
  learnData: '/learn/data',
  learnWalk: '/learn/walk',
} as const;
export type RouteName = keyof typeof ROUTES;

/** The default route. */
export const HOME = '/home';

/**
 * Old tab ids (registry SCREENS, bookmarks, VIN Oracle's old link) -> new paths.
 * `#/learn` was a tab id too, and is also the new hub, so it is not listed.
 */
export const REDIRECTS: Record<string, string> = {
  unit: '/car', price: '/car', decide: '/car', vin: '/car',
  volume: '/market', trends: '/signals', ai: '/learn/ai',
};

export interface Route {
  path: string[];
  query: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '');
  const i = h.indexOf('?');
  const p = i >= 0 ? h.slice(0, i) : h;
  const q = new URLSearchParams(i >= 0 ? h.slice(i + 1) : '');
  const path = p.split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
  return { path, query: q };
}

export function buildHash(path: string | string[], query?: URLSearchParams | Record<string, string | number | null | undefined>): string {
  const segs = typeof path === 'string' ? path.split('/').filter(Boolean) : path;
  const p = '/' + segs.map((s) => encodeURIComponent(s)).join('/');
  let q: URLSearchParams;
  if (query instanceof URLSearchParams) q = query;
  else {
    q = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  }
  const qs = q.toString()
    // `:` and `>` are legal in a fragment; keeping them readable keeps sheet links readable.
    .replace(/%3A/gi, ':').replace(/%3E/gi, '>');
  return '#' + p + (qs ? '?' + qs : '');
}

/**
 * The redirect for an old tab id, or null. `#/unit?model=X&year=&km=` keeps the car:
 * it goes to the model answer, not to an empty entry page.
 */
export function redirectFor(r: Route): string | null {
  if (r.path.length === 0) return buildHash(HOME, keepGlobals(r.query));
  if (r.path.length !== 1) return null;
  const to = REDIRECTS[r.path[0]];
  if (!to) return null;
  const model = r.query.get('model') ?? r.query.get('unit');
  if (to === '/car' && model) {
    const q = keepGlobals(r.query);
    for (const k of ['year', 'km']) { const v = r.query.get(k); if (v) q.set(k, v); }
    return buildHash(['car', 'model', model], q);
  }
  return buildHash(to, keepGlobals(r.query));
}

const GLOBALS = ['lang', 'theme', 'explain'];
function keepGlobals(q: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const k of GLOBALS) { const v = q.get(k); if (v) out.set(k, v); }
  return out;
}

const listeners = new Set<() => void>();
function notify() { listeners.forEach((f) => f()); }
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', notify);
  window.addEventListener('popstate', notify);
}

/**
 * Navigate. `replace` rewrites the current history entry instead of adding one.
 * Pushing a new entry is what makes browser Back close the top sheet (section 5.1).
 */
export function navigate(hash: string, replace = false) {
  if (typeof window === 'undefined') return;
  const target = hash.startsWith('#') ? hash : '#' + hash;
  if (target === location.hash) return;
  if (replace) {
    history.replaceState(history.state, '', `${location.pathname}${location.search}${target}`);
  } else {
    history.pushState(history.state, '', `${location.pathname}${location.search}${target}`);
  }
  notify();
}

export function currentRoute(): Route {
  return parseHash(typeof location === 'undefined' ? '' : location.hash);
}

export interface RouteApi extends Route {
  /** Go to a path with a fresh query (globals lang/theme/explain are carried over). */
  go: (path: string | string[], query?: Record<string, string | number | null | undefined>, replace?: boolean) => void;
  /** Change some query params on the current path; `null` removes one. */
  setQuery: (patch: Record<string, string | number | null | undefined>, replace?: boolean) => void;
}

export function useRoute(): RouteApi {
  const [hash, setHash] = useState(() => (typeof location === 'undefined' ? '' : location.hash));
  useEffect(() => {
    const f = () => setHash(location.hash);
    listeners.add(f);
    f();
    return () => { listeners.delete(f); };
  }, []);
  const r = parseHash(hash);
  return {
    ...r,
    go: (path, query, replace = false) => {
      const q = keepGlobals(r.query);
      for (const [k, v] of Object.entries(query ?? {})) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
      navigate(buildHash(path, q), replace);
    },
    setQuery: (patch, replace = false) => {
      const q = new URLSearchParams(r.query);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === '') q.delete(k); else q.set(k, String(v));
      }
      navigate(buildHash(r.path, q), replace);
    },
  };
}

/** Match a path against a ROUTES pattern; returns the params, or null. `:x?` is optional. */
export function match(pattern: string, path: string[]): Record<string, string> | null {
  const segs = pattern.split('/').filter(Boolean);
  const out: Record<string, string> = {};
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.startsWith(':')) {
      const opt = s.endsWith('?');
      const name = s.slice(1, opt ? -1 : undefined);
      if (path[i] === undefined) { if (opt) continue; return null; }
      out[name] = path[i];
    } else if (path[i] !== s) return null;
  }
  return path.length <= segs.length ? out : null;
}
