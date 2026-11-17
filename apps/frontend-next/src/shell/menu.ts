import { mayCall } from '../auth/access';
import { atLeast } from '../auth/roles';
import type { Role } from '../auth/roles';
import { FEATURE_ROUTES, menuFromRoutes } from './registry';
import { CHAT_PATH } from '../features/assistant/chatLink';
import type { Area, RegisteredRoute } from './registry';

/**
 * The role-aware part of the menu (plan section 6 "Navigation").
 *
 * The four destinations (Car, Market, Signals, Learn) are the bottom bar and are for every
 * role. Everything else sits in the header (wide screens) and in the account menu (narrow
 * ones): "bottom nav stays 4 items". Two entries are built in, gated by the access policy
 * by the id of the route that opens the area, so the menu cannot disagree with the table
 * the gateway is built from:
 *
 *   Dealers  dealers.list   superadmin, admin, expert (experts see names, not staff logins)
 *   Admin    users.list     superadmin, admin
 *
 * A FEATURE adds its own entry without editing this file: in its routes.ts, give one route
 * a `menu` (shell/registry.ts FeatureMenu). The entry is shown to the roles that may open
 * that route (menu.gate, else the route's minRole, else its area's gate, else every
 * signed-in role). An entry whose href equals a built-in's replaces the built-in.
 *
 * Hiding an entry is a courtesy. Typing the address as a lower role still shows the 403 page
 * (RequireRole in the route table) and the backend refuses the data.
 */

export interface MoreItem {
  /** Stable id (React key; `dealers`, `admin`, or the feature route's key). */
  id: string;
  /** Which menu area it belongs to (for the page title and the role gate). */
  area: Area;
  href: string;
  /** English label: an i18n key (the built-ins' Georgian is in the shell's KA file, a feature's in its own). */
  label: string;
  /** The access-policy route that gates it (built-ins always have one). */
  gate?: string;
  /** The lowest role that may see it, used when there is no gate. */
  minRole?: Role | null;
  /** Lower first. Built-ins: Dealers 10, Admin 90. Default for a feature: 50. */
  order: number;
}

type BuiltinArea = Extract<Area, 'dealers' | 'admin'>;
/* i18n:keys */
export const MORE_LABEL: Record<BuiltinArea, string> = {
  dealers: 'Dealers',
  admin: 'Admin',
};
/* i18n:end */

export const MORE_ITEMS: readonly MoreItem[] = [
  { id: 'dealers', area: 'dealers', href: '#/dealers', gate: 'dealers.list', label: MORE_LABEL.dealers, order: 10 },
  { id: 'admin', area: 'admin', href: '#/admin', gate: 'users.list', label: MORE_LABEL.admin, order: 90 },
];

/** Built-ins plus the entries the feature folders declare, de-duplicated by href (a feature wins), in order. */
export function allMenuItems(features: readonly RegisteredRoute[] = FEATURE_ROUTES): MoreItem[] {
  const byHref = new Map<string, MoreItem>();
  for (const m of MORE_ITEMS) byHref.set(m.href, m);
  for (const m of menuFromRoutes(features)) {
    // No gate and no minRole of its own: the gate of its area (Dealers, Admin), as for its route.
    const areaGate = MORE_ITEMS.find((b) => b.area === m.area)?.gate;
    byHref.set(m.href, !m.gate && !m.minRole && areaGate ? { ...m, gate: areaGate } : m);
  }
  return [...byHref.values()].sort((a, b) => a.order - b.order);
}

function mayOpen(role: Role | null | undefined, m: MoreItem): boolean {
  if (!role) return false;
  if (m.gate) return mayCall(role, m.gate);
  if (m.minRole) return atLeast(role, m.minRole);
  return true;
}

/** The entries this role may open, in menu order. No role (signed out): none. */
/** How many menu entries fit in the header row (1024px and up); the rest are in the account menu. */
export const HEADER_MAX = 4;

/**
 * Entries in the header row for a language. Georgian words are about twice as wide: at 1280 and 1440 px only the first
 * entry fitted and All cars, myauto.ge and Admin were clipped, so Georgian (and the long pseudo-language)
 * keep ONE entry in the header and list the rest, Admin included, in the account menu.
 */
export function headerMax(lang: string, long = false): number {
  // Kept for old callers; since the UX refactor the header shows the whole primary menu (Nav.tsx TopNav).
  return lang === 'ka' || long ? 1 : HEADER_MAX;
}

export function visibleMore(role: Role | null | undefined, features?: readonly RegisteredRoute[]): MoreItem[] {
  return allMenuItems(features).filter((m) => mayOpen(role, m));
}

/* ==== The ONE primary menu (UX refactor 2026-10-21, docs/ux/UX-REFACTOR.md section 1; decision D22) ====
 *
 * One row, same order for every role, entries HIDDEN (never greyed) by role:
 *   Car  All cars  Market  Dealers  Learn  Assistant  Admin
 * No "Report" entry (D22: the Car page IS the report) and no top "Signals" (a tab inside Market).
 * Desktop (>= 1024 px): all of them in the header. Narrow: the first four in the bottom bar, the rest
 * behind "More". The account menu holds only the user, language, theme and sign out.
 * The feature `menu` declarations (registry.ts) no longer add header entries; they are kept for
 * allMenuItems()/visibleMore() callers only.
 */
export type PrimaryId = 'car' | 'cars' | 'market' | 'dealers' | 'learn' | 'assistant' | 'admin';
export interface PrimaryItem {
  id: PrimaryId;
  href: string;
  /** English label, an i18n key. */
  label: string;
  /** Georgian condensed label key (header at >= 1024 px in KA), when the full one is too wide. */
  short?: string;
  /** The access-policy route that gates it; none = every signed-in role. */
  gate?: string;
  /** Hash paths (by leading segments) this entry is "on" for, most specific wins. */
  owns: string[][];
}

/* i18n:keys */
export const PRIMARY_LABEL: Record<PrimaryId, string> = {
  car: 'Car', cars: 'All cars', market: 'Market', dealers: 'Dealers', learn: 'Learn', assistant: 'Assistant', admin: 'Admin',
};
export const PRIMARY_SHORT: Partial<Record<PrimaryId, string>> = { cars: 'Cars' };
/* i18n:end */

export const PRIMARY: readonly PrimaryItem[] = [
  { id: 'car', href: '#/car', label: PRIMARY_LABEL.car, owns: [['car'], ['report'], ['vin'], ['compare'], ['simulate']] },
  // #/car/list is the All cars page (features/vehicles); the old #/vehicles redirects there (features/redirects).
  { id: 'cars', href: '#/car/list', label: PRIMARY_LABEL.cars, short: PRIMARY_SHORT.cars,
    owns: [['car', 'list'], ['vehicles'], ['listings'], ['car', 'ai'], ['market', 'listings']] },
  { id: 'market', href: '#/market', label: PRIMARY_LABEL.market, owns: [['market'], ['signals'], ['emerging'], ['volume']] },
  { id: 'dealers', href: '#/dealers', label: PRIMARY_LABEL.dealers, gate: 'dealers.list', owns: [['dealers']] },
  { id: 'learn', href: '#/learn', label: PRIMARY_LABEL.learn, owns: [['learn'], ['about'], ['explain']] },
  // The chat assistant, every signed-in role (the policy route assistant.status); what it reads is decided per role on the server.
  // fefix1: the chat is its own app at /chat/, so the entry links there directly: no detour through #/assistant.
  { id: 'assistant', href: CHAT_PATH, label: PRIMARY_LABEL.assistant, gate: 'assistant.status', owns: [['assistant']] },
  { id: 'admin', href: '#/admin', label: PRIMARY_LABEL.admin, gate: 'users.list', owns: [['admin'], ['ops']] },
];

/** The primary entries this role may open, in menu order. Signed out: none. */
export function primaryFor(role: Role | null | undefined): PrimaryItem[] {
  if (!role) return [];
  return PRIMARY.filter((m) => !m.gate || mayCall(role, m.gate));
}

/** Which primary entry a hash path belongs to: the longest `owns` prefix wins (#/car/list is All cars). */
export function activePrimary(path: readonly string[], items: readonly PrimaryItem[] = PRIMARY): PrimaryId | null {
  let best: { id: PrimaryId; n: number } | null = null;
  for (const m of items) {
    for (const segs of m.owns) {
      if (segs.length > path.length) continue;
      // #/car/vin/<VIN>/ai is the AI decision of a car: still the Car page area.
      if (segs.every((s, i) => path[i] === s) && (!best || segs.length > best.n)) best = { id: m.id, n: segs.length };
    }
  }
  return best?.id ?? null;
}

/** How many primary entries the bottom bar shows below 1024 px; the rest are behind "More". */
export const BOTTOM_MAX = 4;

/**
 * The bottom bar's order below 1024 px (fefix1). The header keeps PRIMARY's order; on a phone the chat was the sixth
 * entry and so always behind "More", where nobody found it. It takes the fourth place; Dealers, Learn and Admin go
 * behind "More". Entries a role may not open are still left out (primaryFor), so every role gets the same order.
 */
export const BOTTOM_ORDER: readonly PrimaryId[] = ['car', 'cars', 'market', 'assistant', 'dealers', 'learn', 'admin'];

/** The entries this role may open, in the bottom bar's order. */
export function bottomFor(role: Role | null | undefined): PrimaryItem[] {
  const items = primaryFor(role);
  const at = (id: PrimaryId) => { const i = BOTTOM_ORDER.indexOf(id); return i < 0 ? BOTTOM_ORDER.length : i; };
  return [...items].sort((a, b) => at(a.id) - at(b.id));
}

/** The id of the entry the current hash path is in: the longest href that is a prefix of it. */
export function activeMoreId(items: readonly MoreItem[], path: readonly string[]): string | null {
  let best: { id: string; n: number } | null = null;
  for (const m of items) {
    const segs = m.href.replace(/^#/, '').split('?')[0].split('/').filter(Boolean);
    if (!segs.length || segs.length > path.length) continue;
    if (segs.every((s, i) => path[i] === s) && (!best || segs.length > best.n)) best = { id: m.id, n: segs.length };
  }
  return best?.id ?? null;
}
