/**
 * The three roles and how they compare (docs/contracts/access-matrix.md section 1).
 * There are no others: a read-only `viewer` for demos is deferred (D7). The backend is
 * authoritative; this file only lets the menu and the route table say what a role may open.
 */
export type Role = 'superadmin' | 'admin' | 'expert';

/** Lowest first. */
export const ROLE_ORDER: readonly Role[] = ['expert', 'admin', 'superadmin'];

export function isRole(x: unknown): x is Role {
  return x === 'superadmin' || x === 'admin' || x === 'expert';
}

/** True when `role` is at least `min` (an admin is at least an expert). Unknown or missing: false. */
export function atLeast(role: Role | null | undefined, min: Role): boolean {
  if (!role) return false;
  return ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(min);
}

/** The lowest role in a set, or null for an empty set. */
export function lowestRole(roles: readonly Role[]): Role | null {
  let best: Role | null = null;
  for (const r of roles) if (best === null || ROLE_ORDER.indexOf(r) < ROLE_ORDER.indexOf(best)) best = r;
  return best;
}

/* i18n:keys */
/** How a role is named to a reader (the English is the key; ka/auth.ts has the Georgian). */
export const ROLE_LABEL: Record<Role, string> = {
  superadmin: 'Super administrator',
  admin: 'Administrator',
  expert: 'Expert',
};
/** "This page is for {role} accounts": the lowest role that may open it, said as "that or higher". */
export const ROLE_OR_HIGHER_LABEL: Record<Role, string> = {
  superadmin: 'Super administrator',
  admin: 'Administrator or higher',
  expert: 'Expert or higher',
};
/* i18n:end */

/** The signed-in person as `GET /api/auth/me` and `POST /api/auth/login` return them. */
export interface AuthUser {
  id: number;
  email: string;
  name: string | null;
  role: Role;
}
