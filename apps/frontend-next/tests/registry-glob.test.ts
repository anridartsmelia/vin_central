import { describe, expect, it } from 'vitest';
import { collectFeatureRoutes, matchPattern } from '../src/shell/registry';
import type { FeatureRoutesModule } from '../src/shell/registry';
import { FEATURE_ROUTES } from '../src/shell/registry';
import { buildKa } from '../src/i18n';

/**
 * The self-registering mechanism with Vite's real `import.meta.glob`, on a fixture feature
 * folder (tests/fixtures/features/demo): a screen is found by adding `routes.ts` and
 * `i18n/<name>.ka.ts`, with no shared file edited. (src/shell/registry.ts and src/i18n/index.ts
 * use the same call on src/features/*.)
 */
const found = import.meta.glob<FeatureRoutesModule>('./fixtures/features/*/routes.ts', { eager: true });
const dicts = import.meta.glob<{ KA: Record<string, string> }>('./fixtures/features/*/i18n/*.ka.ts', { eager: true });

describe('import.meta.glob finds a feature\'s files', () => {
  it('routes.ts', () => {
    expect(Object.keys(found)).toEqual(['./fixtures/features/demo/routes.ts']);
    const list = collectFeatureRoutes(found);
    expect(list.map((r) => [r.pattern, r.area, r.key])).toEqual([
      ['/dealers', 'dealers', 'demo-dealers'], ['/admin/ops/*', 'admin', 'demo-ops'],
    ]);
    expect(matchPattern(list[1].pattern, ['admin', 'ops', 'outcomes'])).toEqual({});
  });
  it('i18n/<name>.ka.ts', () => {
    const [m] = Object.values(dicts);
    expect(m.KA['A sentence only the demo feature has']).toContain('დემო');
  });
});

describe('the real registry', () => {
  it('collects whatever src/features/*/routes.ts declares (none yet: the Lab pages are the built-in table), and the Georgian dictionary builds', () => {
    expect(Array.isArray(FEATURE_ROUTES)).toBe(true);
    const ka = buildKa();
    expect(Object.keys(ka).length).toBeGreaterThan(1500);
    expect(ka['Sign in']).toBe('შესვლა');
    expect(ka['Car']).toBe('მანქანა');           // T40: the four destinations
    expect(ka['Learn']).toBe('ახსნა');
  });
});
