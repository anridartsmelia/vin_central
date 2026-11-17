import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import type { Role } from '../auth/roles';

/**
 * The feature registry: a screen joins the app by adding a file,
 * never by editing a shared one.
 *
 *   src/features/<name>/routes.ts      export default [ { pattern, page, key, area }, ... ]
 *   src/features/<name>/i18n/<name>.ka.ts   export const KA = { 'English sentence': 'ქართული', ... }
 *
 * Vite's `import.meta.glob` finds every such file at build time. `routes.ts` is loaded
 * eagerly but only DECLARES the routes: the page itself is a `() => import('./XPage')`
 * that loads when the route is first opened, so a screen costs the entry chunk nothing.
 *
 * A feature route
 *   pattern  a hash path in the form of kit/route.ts ROUTES: '/dealers', '/dealers/:id',
 *            '/admin/ops/*' (a trailing /* matches the path and anything below it)
 *   page     the lazy loader; the module's default export is the page, no props, reading its
 *            own route with useRoute()
 *   key      stable per page component, so moving inside a page keeps its state
 *   area     which menu entry it belongs to: car, market, signals, learn, dealers, admin
 *   minRole  the lowest role that may open it. Default: the role of its area in the access
 *            policy (dealers: dealers.list, admin: users.list), so a page that forgets to say
 *            is still gated. The backend refuses the data either way.
 *   needs    what the loaded data must hold ('price', 'ai'), as in shell/routes.tsx
 *
 * Features are matched BEFORE the built-in Lab pages, so a ported screen (the new Car page)
 * takes over its address by declaring it, without anyone editing shell/routes.tsx.
 */

export type Area = 'car' | 'market' | 'signals' | 'learn' | 'dealers' | 'admin';
export type Need = 'price' | 'ai';

export interface FeatureRoute {
  pattern: string;
  page: () => Promise<{ default: ComponentType }>;
  key: string;
  area: Area;
  minRole?: Role;
  needs?: Need[];
  /** Optional: an entry for this route in the header menu / account menu (shell/menu.ts). */
  menu?: FeatureMenu;
}

/**
 * A menu entry declared by a feature. Put it on ONE route of the feature, normally its
 * start page. Shown in the header from 1024px and in the account menu below that, never in the
 * bottom bar (which stays the four destinations).
 *
 *   label    English text, an i18n key: add its Georgian to the feature's i18n/<name>.ka.ts
 *   href     default '#' + pattern (a pattern with :params or * needs an explicit href)
 *   order    lower first; built-ins are Dealers 10 and Admin 90; default 50
 *   gate     an access-policy route id (auth/access.generated.ts), e.g. 'users.list'. Without
 *            it the entry is shown to the route's minRole and up, else to the roles of its
 *            area (dealers: dealers.list, admin: users.list), else to every signed-in role.
 */
export interface FeatureMenu {
  label: string;
  href?: string;
  order?: number;
  gate?: string;
}

/** The menu entries the routes declare, raw (shell/menu.ts adds the built-ins and the gates). */
export interface RawMenuEntry {
  id: string; area: Area; href: string; label: string; gate?: string; minRole?: Role | null; order: number;
}
export function menuFromRoutes(routes: readonly RegisteredRoute[]): RawMenuEntry[] {
  const out: RawMenuEntry[] = [];
  for (const r of routes) {
    if (!r.menu) continue;
    const href = r.menu.href ?? (/[:*]/.test(r.pattern) ? null : '#' + r.pattern);
    if (!href) throw new Error(`${r.from}: route ${r.pattern} has a menu entry but no href`);
    out.push({ id: r.key, area: r.area, href, label: r.menu.label, gate: r.menu.gate,
               minRole: r.minRole ?? null, order: r.menu.order ?? 50 });
  }
  return out;
}

export interface FeatureRoutesModule {
  default?: FeatureRoute[];
  routes?: FeatureRoute[];
}

export interface RegisteredRoute extends Omit<FeatureRoute, 'page'> {
  Page: LazyExoticComponent<ComponentType>;
  /** The file that declared it, for the duplicate report. */
  from: string;
}

/**
 * Pure: turn the glob's modules into one ordered list (file path order, then declaration
 * order). Throws on a malformed route or on two features claiming the same pattern, because
 * a silent winner would be a page that mysteriously disappears.
 */
export function collectFeatureRoutes(mods: Record<string, FeatureRoutesModule>): RegisteredRoute[] {
  const out: RegisteredRoute[] = [];
  const claimed = new Map<string, string>();
  for (const from of Object.keys(mods).sort()) {
    const list = mods[from].default ?? mods[from].routes ?? [];
    if (!Array.isArray(list)) throw new Error(`${from}: routes must be an array`);
    for (const r of list) {
      if (!r || typeof r.pattern !== 'string' || !r.pattern.startsWith('/')) throw new Error(`${from}: a route needs a pattern starting with /`);
      if (typeof r.page !== 'function') throw new Error(`${from}: route ${r.pattern} needs a page loader`);
      if (!r.key || !r.area) throw new Error(`${from}: route ${r.pattern} needs a key and an area`);
      const prev = claimed.get(r.pattern);
      if (prev) throw new Error(`${from}: pattern ${r.pattern} is already claimed by ${prev}`);
      claimed.set(r.pattern, from);
      const { page, ...rest } = r;
      out.push({ ...rest, Page: lazy(page), from });
    }
  }
  return out;
}

/** Match a hash path against a pattern; `/*` at the end matches the prefix and anything below. */
export function matchPattern(pattern: string, path: string[]): Record<string, string> | null {
  const segs = pattern.split('/').filter(Boolean);
  const rest = segs[segs.length - 1] === '*';
  const fixed = rest ? segs.slice(0, -1) : segs;
  const out: Record<string, string> = {};
  for (let i = 0; i < fixed.length; i++) {
    const s = fixed[i];
    if (s.startsWith(':')) {
      const opt = s.endsWith('?');
      const name = s.slice(1, opt ? -1 : undefined);
      if (path[i] === undefined) { if (opt) continue; return null; }
      out[name] = path[i];
    } else if (path[i] !== s) return null;
  }
  return rest || path.length <= fixed.length ? out : null;
}

const GLOB = import.meta.glob<FeatureRoutesModule>('../features/*/routes.ts', { eager: true });

/** Every route the feature folders declare, in match order. */
export const FEATURE_ROUTES: RegisteredRoute[] = collectFeatureRoutes(GLOB);
