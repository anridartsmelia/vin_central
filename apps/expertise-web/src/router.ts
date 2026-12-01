import { useEffect, useState } from 'react';

/**
 * Three pages, plain paths (server.mjs answers every non-file path with index.html):
 *   /login        sign in (?next= the page to return to)
 *   /  /c/<id>    search: the start, or one check
 *   /history      search history
 */
export type Route =
  | { page: 'login'; next: string }
  | { page: 'search'; id: number | null }
  | { page: 'history' };

export function parse(path: string, search = ''): Route {
  if (path === '/login') {
    const next = new URLSearchParams(search).get('next') ?? '/';
    return { page: 'login', next: next.startsWith('/') && !next.startsWith('//') ? next : '/' };
  }
  if (path === '/history') return { page: 'history' };
  const m = /^\/c\/(\d{1,12})\/?$/.exec(path);
  return { page: 'search', id: m ? Number(m[1]) : null };
}

/**
 * The app's own navigations tell the route hook directly. A synthetic 'popstate' event would also work, but React gives an
 * update made inside that event a higher priority than one made just before it outside, so "signed in" and "now on the
 * search page" landed in two renders, and the one in between (search page, nobody signed in) sent the user back to sign-in.
 */
const listeners = new Set<() => void>();

export function go(path: string, replace = false): void {
  if (replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  listeners.forEach((f) => f());
  window.scrollTo(0, 0);
}

export function useRoute(): Route {
  const read = () => parse(window.location.pathname, window.location.search);
  const [route, setRoute] = useState<Route>(read);
  useEffect(() => {
    const on = () => setRoute(read());
    listeners.add(on);
    // Back and forward buttons.
    window.addEventListener('popstate', on);
    return () => {
      listeners.delete(on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  return route;
}
