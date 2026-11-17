import { describe, expect, it } from 'vitest';
import { parseHash } from '../src/kit/route';
import { VIN_RE, areaOf, destOf, redirectTo, resolve } from '../src/shell/routes';
import { collectFeatureRoutes, matchPattern } from '../src/shell/registry';
import type { FeatureRoute } from '../src/shell/registry';

/** Hash routes, the redirects and the feature registry (shell/routes.tsx, shell/registry.ts). */
const to = (hash: string) => redirectTo(parseHash(hash));
const VIN = '4T1BF1FK2EU336816';

describe('redirects', () => {
  it('the empty path goes to the start page', () => {
    expect(to('#/')).toBe('#/home');
    expect(to('')).toBe('#/home');
    expect(to('#/?lang=ka')).toBe('#/home?lang=ka');
  });
  it('old Lab tab ids go to their new destination', () => {
    expect(to('#/volume')).toBe('#/market');
    expect(to('#/trends')).toBe('#/signals');
    expect(to('#/ai')).toBe('#/learn/ai');
    expect(to('#/unit?model=X&year=2015&km=120000')).toBe('#/car/model/X?year=2015&km=120000');
  });
  it('the old VIN tab keeps the car', () => {
    expect(to(`#/vin?vin=${VIN}&repair=1500&margin=10&junk=1`)).toBe(`#/car/vin/${VIN}?repair=1500&margin=10`);
    expect(to('#/vin')).toBe('#/car');
  });
  it('VIN Oracle\'s address #/<VIN> goes to #/car/vin/<VIN>, repair and globals kept', () => {
    expect(to(`#/${VIN}`)).toBe(`#/car/vin/${VIN}`);
    expect(to(`#/${VIN}?repair=1500&lang=ka&theme=dark&explain=1&other=2`)).toBe(`#/car/vin/${VIN}?repair=1500&lang=ka&theme=dark&explain=1`);
    expect(to(`#/${VIN.toLowerCase()}`)).toBe(`#/car/vin/${VIN}`);
  });
  it('real routes are not redirected', () => {
    for (const h of ['#/car', `#/car/vin/${VIN}`, '#/market/segment/Sedan', '#/signals', '#/learn/words/term', '#/dealers', '#/admin/users']) {
      expect(to(h)).toBeNull();
    }
  });
  it('a 17-character word with I, O or Q, or of another length, is not a VIN', () => {
    expect(VIN_RE.test(VIN)).toBe(true);
    expect(VIN_RE.test('4T1BF1FK2EU33681I')).toBe(false);
    expect(VIN_RE.test('4T1BF1FK2EU33681O')).toBe(false);
    expect(VIN_RE.test('4T1BF1FK2EU3368')).toBe(false);
    expect(to('#/4T1BF1FK2EU33681O')).toBeNull();
  });
});

describe('resolve', () => {
  it('the Lab pages resolve to their destination, open to every role', () => {
    for (const [path, dest] of [[['car'], 'car'], [['car', 'vin', VIN], 'car'], [['market'], 'market'], [['market', 'segment', 'Sedan'], 'market'],
      [['signals'], 'signals'], [['learn'], 'learn'], [['learn', 'record'], 'learn'], [['learn', 'words', 'x'], 'learn']] as [string[], string][]) {
      const r = resolve(path);
      expect(r.page, path.join('/')).not.toBeNull();
      expect(r.dest).toBe(dest);
      expect(r.minRole).toBeNull();
    }
  });
  it('by-model needs prices and the AI page needs the AI comparison', () => {
    expect(resolve(['car', 'model', 'X']).needs).toEqual(['price']);
    expect(resolve(['learn', 'ai']).needs).toEqual(['ai']);
  });
  it('Dealers is for every role, Admin for admin and above (from the access policy, not hard-coded)', () => {
    expect(resolve(['dealers']).minRole).toBe('expert');
    expect(resolve(['dealers', '12']).area).toBe('dealers');
    expect(resolve(['admin']).minRole).toBe('admin');
    expect(resolve(['admin', 'ops', 'outcomes']).minRole).toBe('admin');
    expect(resolve(['admin']).dest).toBeNull();
  });
  it('an address no page answers has no page', () => {
    expect(resolve(['nonsense']).page).toBeNull();
    expect(resolve(['nonsense']).minRole).toBeNull();
  });
  it('destOf and areaOf', () => {
    expect(destOf(['market', 'segment'])).toBe('market');
    expect(destOf(['dealers'])).toBeNull();
    expect(areaOf(['dealers'])).toBe('dealers');
    expect(areaOf(['admin', 'users'])).toBe('admin');
    expect(areaOf(['zzz'])).toBeNull();
  });
});

describe('the feature registry', () => {
  const page = () => Promise.resolve({ default: () => null });
  const r = (pattern: string, extra: Partial<FeatureRoute> = {}): FeatureRoute => ({ pattern, page, key: pattern, area: 'dealers', ...extra });

  it('collects routes in file order and lazy-wraps the pages', () => {
    const list = collectFeatureRoutes({
      '../features/b/routes.ts': { default: [r('/dealers/groups')] },
      '../features/a/routes.ts': { default: [r('/dealers'), r('/dealers/:id')] },
    });
    expect(list.map((x) => x.pattern)).toEqual(['/dealers', '/dealers/:id', '/dealers/groups']);
    expect(list[0].from).toBe('../features/a/routes.ts');
    expect(typeof list[0].Page).toBe('object'); // React.lazy
  });
  it('accepts a named `routes` export too', () => {
    expect(collectFeatureRoutes({ 'x/routes.ts': { routes: [r('/admin', { area: 'admin' })] } })).toHaveLength(1);
  });
  it('refuses two features claiming one pattern (a silent winner would be a page that vanishes)', () => {
    expect(() => collectFeatureRoutes({
      'a/routes.ts': { default: [r('/dealers')] }, 'b/routes.ts': { default: [r('/dealers')] },
    })).toThrow(/already claimed/);
  });
  it('refuses a malformed route', () => {
    expect(() => collectFeatureRoutes({ 'a/routes.ts': { default: [{ ...r('dealers') }] } })).toThrow(/pattern/);
    expect(() => collectFeatureRoutes({ 'a/routes.ts': { default: [{ ...r('/x'), key: '' }] } })).toThrow(/key/);
    expect(() => collectFeatureRoutes({ 'a/routes.ts': { default: [{ ...r('/x'), page: undefined as never }] } })).toThrow(/loader/);
  });
  it('matches patterns: params, optional params, and a trailing /* for a whole subtree', () => {
    expect(matchPattern('/dealers/:id', ['dealers', '7'])).toEqual({ id: '7' });
    expect(matchPattern('/dealers/:id', ['dealers'])).toBeNull();
    expect(matchPattern('/dealers/:id', ['dealers', '7', 'x'])).toBeNull();
    expect(matchPattern('/learn/words/:term?', ['learn', 'words'])).toEqual({});
    expect(matchPattern('/admin/ops/*', ['admin', 'ops'])).toEqual({});
    expect(matchPattern('/admin/ops/*', ['admin', 'ops', 'outcomes', 'x'])).toEqual({});
    expect(matchPattern('/admin/ops/*', ['admin', 'users'])).toBeNull();
  });
});
