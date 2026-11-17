import { ACCESS_ROUTES } from './access.generated';
import type { AccessRoute } from './access.generated';
import { lowestRole } from './roles';
import type { Role } from './roles';

/**
 * Who may call what, read from the generated policy (src/auth/access.generated.ts, which
 * mirrors docs/contracts/route-policy.json and the gateway's own table).
 * The menu and the route table ask here instead of hard-coding roles, so there is one source.
 *
 * The backend is authoritative. Hiding a link is never the control: this only keeps a person
 * from being shown a page that would answer 403.
 */
const BY_ID: ReadonlyMap<string, AccessRoute> = new Map(ACCESS_ROUTES.map((r) => [r.id, r]));

export function routeById(id: string): AccessRoute | undefined {
  return BY_ID.get(id);
}

/** The roles that may call the route, or null when it is not a role route (public, service ...). */
export function rolesFor(id: string): Role[] | null {
  const r = BY_ID.get(id);
  return r && Array.isArray(r.who) ? [...r.who] : null;
}

/** The lowest role that may call the route; null for a public or service route, or an unknown id. */
export function minRoleFor(id: string): Role | null {
  const roles = rolesFor(id);
  return roles ? lowestRole(roles) : null;
}

/** May this role call the route? A public route: yes for everyone. Unknown or service: no. */
export function mayCall(role: Role | null | undefined, id: string): boolean {
  const r = BY_ID.get(id);
  if (!r) return false;
  if (r.who === 'public') return true;
  return !!role && Array.isArray(r.who) && r.who.includes(role);
}

export function allRoutes(): readonly AccessRoute[] {
  return ACCESS_ROUTES;
}
