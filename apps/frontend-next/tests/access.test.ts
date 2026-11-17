import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ACCESS_ROUTES } from '../src/auth/access.generated';
import { mayCall, minRoleFor, rolesFor, routeById } from '../src/auth/access';
import { ROLE_ORDER, atLeast, isRole, lowestRole } from '../src/auth/roles';
import { MORE_ITEMS, visibleMore } from '../src/shell/menu';

/**
 * Roles, the generated access policy and the role-aware menu. The policy file is generated
 * from docs/contracts/route-policy.json (scripts/gen-access-stopgap.mjs until the generator
 * replaces it); one test here re-reads the JSON and fails if the generated file has drifted.
 */
const POLICY = fileURLToPath(new URL('../../../docs/contracts/route-policy.json', import.meta.url));

describe('roles', () => {
  it('order and comparison', () => {
    expect([...ROLE_ORDER]).toEqual(['expert', 'admin', 'superadmin']);
    expect(atLeast('superadmin', 'admin')).toBe(true);
    expect(atLeast('admin', 'admin')).toBe(true);
    expect(atLeast('expert', 'admin')).toBe(false);
    expect(atLeast(null, 'expert')).toBe(false);
    expect(atLeast(undefined, 'expert')).toBe(false);
    expect(lowestRole(['superadmin', 'admin'])).toBe('admin');
    expect(lowestRole([])).toBeNull();
    expect(isRole('viewer')).toBe(false);
    expect(isRole('expert')).toBe(true);
  });
});

describe('the generated policy', () => {
  it('has the Lab, registry and ops gateway routes and Nest\'s own', () => {
    expect(ACCESS_ROUTES.filter((r) => r.area === 'gateway').length).toBeGreaterThanOrEqual(45);
    expect(ACCESS_ROUTES.filter((r) => r.area === 'native').length).toBeGreaterThanOrEqual(80);
    expect(new Set(ACCESS_ROUTES.map((r) => r.id)).size).toBe(ACCESS_ROUTES.length);
  });

  it('the route table the menu relies on', () => {
    expect(rolesFor('dealers.list')).toEqual(['superadmin', 'admin', 'expert']);
    expect(minRoleFor('dealers.list')).toBe('expert');
    expect(minRoleFor('users.list')).toBe('admin');
    expect(minRoleFor('ops.monitor')).toBe('admin');
    expect(minRoleFor('ops.promote')).toBe('superadmin');
    expect(minRoleFor('lab.vinprice')).toBe('expert');
    expect(rolesFor('auth.login')).toBeNull();            // public: not a role route
    expect(rolesFor('workerapi.claim')).toBeNull();       // a service token
    expect(routeById('no.such.route')).toBeUndefined();
  });

  it('mayCall: a role, a public route, an unknown id', () => {
    expect(mayCall('expert', 'users.list')).toBe(false);
    expect(mayCall('admin', 'users.list')).toBe(true);
    expect(mayCall('expert', 'auth.login')).toBe(true);
    expect(mayCall(null, 'auth.login')).toBe(true);
    expect(mayCall(null, 'users.list')).toBe(false);
    expect(mayCall('superadmin', 'workerapi.claim')).toBe(false);
    expect(mayCall('superadmin', 'no.such.route')).toBe(false);
  });

  it.skipIf(!existsSync(POLICY))('has not drifted from docs/contracts/route-policy.json', () => {
    const policy = JSON.parse(readFileSync(POLICY, 'utf8'));
    const ids = [...policy.gateway, ...policy.native].map((r: { id: string }) => r.id).sort();
    expect(ACCESS_ROUTES.map((r) => r.id).sort()).toEqual(ids);
    for (const r of policy.gateway) {
      const want: string[] = policy.role_sets[r.roles];
      expect(rolesFor(r.id), r.id).toEqual(want);
    }
    for (const r of policy.native) {
      const g = ACCESS_ROUTES.find((x) => x.id === r.id)!;
      if (policy.role_sets[r.target]) expect(g.who, r.id).toEqual(policy.role_sets[r.target]);
      else expect(g.who, r.id).toBe(r.target);
    }
  });
});

describe('the role-aware menu', () => {
  it('an expert sees Dealers and not Admin', () => {
    expect(visibleMore('expert', []).map((m) => m.area)).toEqual(['dealers']);
  });
  it('an admin and a superadmin see both', () => {
    expect(visibleMore('admin', []).map((m) => m.area)).toEqual(['dealers', 'admin']);
    expect(visibleMore('superadmin', []).map((m) => m.area)).toEqual(['dealers', 'admin']);
  });
  it('nobody signed in sees nothing', () => {
    expect(visibleMore(null)).toEqual([]);
    expect(visibleMore(undefined)).toEqual([]);
  });
  it('every entry is gated by a route that exists in the policy', () => {
    for (const m of MORE_ITEMS) expect(routeById(m.gate), m.gate).toBeDefined();
  });
});
