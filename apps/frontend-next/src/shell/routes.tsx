import { lazy } from 'react';
import type { ElementType } from 'react';
import { ROUTES, buildHash, match, redirectFor } from '../kit/route';
import type { Route } from '../kit/route';
import { minRoleFor } from '../auth/access';
import type { Role } from '../auth/roles';
import { FEATURE_ROUTES, matchPattern } from './registry';
import type { Area, Need } from './registry';
import { AreaSoon } from './States';

// Pages load on demand. Besides a smaller first load, this keeps one page's broken import
// (a module that fails to load) from blanking the whole app: the failure reaches the
// PageBoundary around that page, and the header, nav and other pages keep working.
const CarPage = lazy(() => import('../features/car/CarPage'));
const MarketPage = lazy(() => import('../features/market/MarketPage'));
const SegmentPage = lazy(() => import('../features/market/SegmentPage'));
const TrackRecordPage = lazy(() => import('../features/market/TrackRecordPage'));
const SignalsPage = lazy(() => import('../features/signals/SignalsPage'));
const LearnPage = lazy(() => import('../features/learn/LearnPage'));

/**
 * Hash routes -> pages (spec 3.2, frozen contract 11.4). Every page is a default export
 * with no props that reads its own route with useRoute(); this table only decides WHICH
 * page is on screen, which menu entry it belongs to and who may open it.
 *
 * Order of resolution:
 *   1. routes the feature folders declare (shell/registry.ts, src/features/<name>/routes.ts)
 *   2. the built-in Lab pages below
 *   3. `#/learn/<anything>` is LearnPage's to read
 *   4. `#/dealers/**` and `#/admin/**` with no page yet: a "not built yet" page, gated by role
 *   5. nothing: the not-found page
 *
 *   #/car  #/car/vin/<VIN>  #/car/model/<unit>        CarPage          (WP3; model mode WP4)
 *   #/market                                          MarketPage       (WP5)
 *   #/market/segment/<seg>  #/market/model/<unit>     SegmentPage      (WP5)
 *   #/signals                                         SignalsPage      (WP6)
 *   #/learn/record                                    TrackRecordPage  (WP5)
 *   #/learn  and every other #/learn/<sub>            LearnPage        (WP9)
 *
 * Old tab ids (#/unit, #/price, #/decide, #/vin, #/volume, #/trends, #/ai) redirect through
 * kit/route.ts REDIRECTS; see redirectTo() below for the cases added here.
 */

/** The four destinations of the bottom nav (decision D5). Dealers and Admin are menu areas, not destinations. */
export type Dest = 'car' | 'market' | 'signals' | 'learn';
export const DESTS: Dest[] = ['car', 'market', 'signals', 'learn'];
export const DEST_HOME: Record<Dest, string> = {
  car: ROUTES.car, market: ROUTES.market, signals: ROUTES.signals, learn: ROUTES.learn,
};

export type { Area, Need };

/** Menu areas outside the four destinations: where they start, and the access-policy route that gates them. */
export const AREA_HOME: Record<Area, string> = {
  ...DEST_HOME, dealers: '/dealers', admin: '/admin',
};
export const AREA_GATE: Partial<Record<Area, string>> = { dealers: 'dealers.list', admin: 'users.list' };

export interface Resolved {
  /** The page to render, or null for an address no page answers. */
  page: ElementType | null;
  /** Stable per page component, so moving inside a page keeps its state. */
  key: string;
  /** The bottom-nav destination it belongs to, if it is one of the four. */
  dest: Dest | null;
  /** The menu area it belongs to (the four, Dealers or Admin). */
  area: Area | null;
  needs: Need[];
  /** The lowest role that may open it, or null for every signed-in role. */
  minRole: Role | null;
}

interface Entry { pattern: string; page: ElementType; key: string; dest: Dest; needs?: Need[] }

// Order matters: the first match wins, so the specific /learn/record comes before /learn/*.
const TABLE: Entry[] = [
  { pattern: ROUTES.car, page: CarPage, key: 'car', dest: 'car' },
  { pattern: ROUTES.carVin, page: CarPage, key: 'car', dest: 'car' },
  { pattern: ROUTES.carModel, page: CarPage, key: 'car', dest: 'car', needs: ['price'] },
  { pattern: ROUTES.market, page: MarketPage, key: 'market', dest: 'market' },
  { pattern: ROUTES.marketSegment, page: SegmentPage, key: 'segment', dest: 'market' },
  { pattern: ROUTES.marketModel, page: SegmentPage, key: 'segment', dest: 'market' },
  { pattern: ROUTES.signals, page: SignalsPage, key: 'signals', dest: 'signals' },
  { pattern: ROUTES.learnRecord, page: TrackRecordPage, key: 'record', dest: 'learn' },
  { pattern: ROUTES.learnAi, page: LearnPage, key: 'learn', dest: 'learn', needs: ['ai'] },
];

const isDest = (a: Area): a is Dest => (DESTS as string[]).includes(a);

/** The lowest role for an area from the access policy; a feature route's own `minRole` wins. */
export function gateFor(area: Area | null, explicit?: Role): Role | null {
  if (explicit) return explicit;
  const id = area ? AREA_GATE[area] : undefined;
  return id ? minRoleFor(id) : null;
}

export function resolve(path: string[]): Resolved {
  for (const f of FEATURE_ROUTES) {
    if (matchPattern(f.pattern, path)) {
      return { page: f.Page, key: f.key, dest: isDest(f.area) ? f.area : null, area: f.area,
               needs: f.needs ?? [], minRole: gateFor(f.area, f.minRole) };
    }
  }
  for (const e of TABLE) {
    if (match(e.pattern, path)) {
      return { page: e.page, key: e.key, dest: e.dest, area: e.dest, needs: e.needs ?? [], minRole: null };
    }
  }
  // Every other #/learn/<sub>[/<id>] is LearnPage's to read (methods, method, words, term,
  // test, data, walk, and whatever WP9 adds).
  if (path[0] === 'learn') return { page: LearnPage, key: 'learn', dest: 'learn', area: 'learn', needs: [], minRole: null };
  // Dealers and Admin are built. Until a feature declares them the menu entry and
  // the address exist and say so, gated by role like the real page will be.
  if (path[0] === 'dealers' || path[0] === 'admin') {
    const area = path[0] as Area;
    return { page: SOON[area] ?? null, key: `soon-${area}`, dest: null, area, needs: [], minRole: gateFor(area) };
  }
  return { page: null, key: 'missing', dest: null, area: null, needs: [], minRole: null };
}

const SOON: Partial<Record<Area, ElementType>> = {
  dealers: () => <AreaSoon area="dealers" />,
  admin: () => <AreaSoon area="admin" />,
};

/** Which destination a path belongs to, for the nav's aria-current. */
export function destOf(path: string[]): Dest | null {
  const d = path[0];
  return (DESTS as string[]).includes(d) ? (d as Dest) : null;
}

/** Which menu area a path belongs to (the four, Dealers or Admin). */
export function areaOf(path: string[]): Area | null {
  const d = path[0];
  return d === 'dealers' || d === 'admin' || (DESTS as string[]).includes(d) ? (d as Area) : null;
}

/** A 17-character VIN: letters and digits, no I, O or Q. */
export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;

/**
 * Where an address should go instead, or null to render it as it is.
 * kit/route.ts handles the empty path and the old tab ids. Added here:
 *  - the old VIN tab with a VIN in its query (`#/vin?vin=X&repair=Y`) keeps the car, the same
 *    way `#/unit?model=` already keeps the model, instead of dropping the reader on an empty
 *    entry page;
 *  - VIN Oracle's own address `#/<VIN>?repair=&lang=` (its page is dissolved into the Car
 *    page) goes to `#/car/vin/<VIN>` with the repair, bid-policy and global settings kept.
 */
export function redirectTo(r: Route): string | null {
  const keep = (q: URLSearchParams, keys: string[]) => {
    const out = new URLSearchParams();
    for (const k of keys) { const v = q.get(k); if (v) out.set(k, v); }
    return out;
  };
  if (r.path.length === 1 && r.path[0] === 'vin') {
    const vin = r.query.get('vin');
    if (vin) return buildHash(['car', 'vin', vin], keep(r.query, ['repair', 'margin', 'capital', 'buffer', 'lang', 'theme', 'explain']));
  }
  if (r.path.length === 1 && VIN_RE.test(r.path[0])) {
    return buildHash(['car', 'vin', r.path[0].toUpperCase()], keep(r.query, ['repair', 'margin', 'capital', 'buffer', 'lang', 'theme', 'explain']));
  }
  return redirectFor(r);
}
