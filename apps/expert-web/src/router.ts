import { useEffect, useState } from 'react';

/**
 * Three pages under /v2 (apps/expertise-web/server.mjs answers every /v2 path that is not a file with this app's index.html):
 *   /v2/login        sign in (?next= the page to return to)
 *   /v2/  /v2/c/<id> search: the start, or one check
 *   /v2/history      search history
 */
export const BASE = '/v2';

export type Route =
  | { page: 'login'; next: string }
  | { page: 'search'; id: number | null }
  | { page: 'history' };

export function parse(fullPath: string, search = ''): Route {
  const path = fullPath.startsWith(BASE) ? fullPath.slice(BASE.length) || '/' : fullPath;
  if (path === '/login') {
    const next = new URLSearchParams(search).get('next') ?? `${BASE}/`;
    return { page: 'login', next: next.startsWith(`${BASE}/`) && !next.startsWith('//') ? next : `${BASE}/` };
  }
  if (path === '/history') return { page: 'history' };
  const m = /^\/c\/(\d{1,12})\/?$/.exec(path);
  return { page: 'search', id: m ? Number(m[1]) : null };
}

/** The app's own path for a page: href('/history') = '/v2/history'. */
export const href = (p: string) => `${BASE}${p}`;

/**
 * The app's navigations call the route hook directly. A synthetic 'popstate' would run at a higher priority than the update
 * made just before it, and "signed in" and "now on the search page" would land in two renders.
 */
const listeners = new Set<() => void>();

export function go(path: string, replace = false): void {
  const to = path.startsWith(BASE) ? path : href(path);
  if (replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  listeners.forEach((f) => f());
  window.scrollTo(0, 0);
}

export function useRoute(): Route {
  const read = () => parse(window.location.pathname, window.location.search);
  const [route, setRoute] = useState<Route>(read);
  useEffect(() => {
    const on = () => setRoute(read());
    listeners.add(on);
    window.addEventListener('popstate', on);
    return () => {
      listeners.delete(on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  return route;
}

/** Phone layout below 760px, as the design. */
export function useNarrow(): boolean {
  const q = () => window.innerWidth < 760;
  const [narrow, setNarrow] = useState(q);
  useEffect(() => {
    const on = () => setNarrow(q());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return narrow;
}
