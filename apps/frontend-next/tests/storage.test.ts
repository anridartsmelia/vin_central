import { afterEach, describe, expect, it, vi } from 'vitest';
import { DROPPED, KEYS, MIGRATIONS, migrateStorage, storageGet, storageRemove, storageSet } from '../src/kit/storage';

/** One try/catch wrapper, one `vp.*` key set, and the old keys of the two apps this one replaces (kit/storage.ts). */
function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('the wrapper never throws', () => {
  it('works on a normal storage', () => {
    vi.stubGlobal('window', { localStorage: fakeStorage() });
    expect(storageSet(KEYS.lang, 'ka')).toBe(true);
    expect(storageGet(KEYS.lang)).toBe('ka');
    storageRemove(KEYS.lang);
    expect(storageGet(KEYS.lang)).toBeNull();
  });

  it('is silent when storage throws on every call (a private window, a blocked policy)', () => {
    const boom = () => { throw new Error('SecurityError'); };
    vi.stubGlobal('window', { localStorage: { getItem: boom, setItem: boom, removeItem: boom } });
    expect(storageGet('vp.x')).toBeNull();
    expect(storageSet('vp.x', '1')).toBe(false);
    expect(() => storageRemove('vp.x')).not.toThrow();
    expect(migrateStorage()).toEqual({ moved: [], removed: [] });
  });

  it('is silent when the accessor itself throws', () => {
    vi.stubGlobal('window', { get localStorage(): never { throw new Error('denied'); } });
    expect(storageGet('vp.x')).toBeNull();
    expect(storageSet('vp.x', '1')).toBe(false);
  });

  it('is silent when there is no window at all (a test, a server render)', () => {
    expect(storageGet('vp.x')).toBeNull();
    expect(storageSet('vp.x', '1')).toBe(false);
  });
});

describe('migration to vp.*', () => {
  it('moves the Lab keys', () => {
    const s = fakeStorage({ 'demandlab.lang': 'ka', 'demandlab.theme': 'dark', 'demandlab.explain': '1', 'demandlab.coach': '1' });
    vi.stubGlobal('window', { localStorage: s });
    const r = migrateStorage();
    expect(s.getItem('vp.lang')).toBe('ka');
    expect(s.getItem('vp.theme')).toBe('dark');
    expect(s.getItem('vp.explain')).toBe('1');
    expect(s.getItem('vp.coach')).toBe('1');
    expect([...s.m.keys()].filter((k) => k.startsWith('demandlab.'))).toEqual([]);
    expect(r.moved).toHaveLength(4);
  });

  it('moves vin-central\'s keys and deletes its token', () => {
    const s = fakeStorage({ 'vc.lang': 'ka', 'vc.theme': 'light', 'vc.layout': 'grid', 'vc.myauto.layout': 'table', 'vc.token': 'a.b.c' });
    vi.stubGlobal('window', { localStorage: s });
    migrateStorage();
    expect(s.getItem('vp.lang')).toBe('ka');
    expect(s.getItem('vp.theme')).toBe('light');
    expect(s.getItem('vp.vehicles.layout')).toBe('grid');
    expect(s.getItem('vp.myauto.layout')).toBe('table');
    expect(s.getItem('vc.token')).toBeNull();
    expect([...s.m.keys()].sort()).toEqual(['vp.lang', 'vp.myauto.layout', 'vp.theme', 'vp.vehicles.layout']);
  });

  it('prefers the Lab language over vin-central\'s, and the old report language last', () => {
    const s = fakeStorage({ 'demandlab.lang': 'en', 'vc.lang': 'ka', 'vc.reportLang': 'ka' });
    vi.stubGlobal('window', { localStorage: s });
    migrateStorage();
    expect(s.getItem('vp.lang')).toBe('en');
    expect([...s.m.keys()]).toEqual(['vp.lang']);
    const t = fakeStorage({ 'vc.reportLang': 'ka' });
    vi.stubGlobal('window', { localStorage: t });
    migrateStorage();
    expect(t.getItem('vp.lang')).toBe('ka');
  });

  it('never overwrites a choice already made in this app, but still removes the old key', () => {
    const s = fakeStorage({ 'vp.theme': 'dark', 'demandlab.theme': 'light' });
    vi.stubGlobal('window', { localStorage: s });
    const r = migrateStorage();
    expect(s.getItem('vp.theme')).toBe('dark');
    expect(s.getItem('demandlab.theme')).toBeNull();
    expect(r.moved).toEqual([]);
  });

  it('is idempotent', () => {
    const s = fakeStorage({ 'demandlab.lang': 'ka', 'vc.token': 'x' });
    vi.stubGlobal('window', { localStorage: s });
    migrateStorage();
    const after = JSON.stringify([...s.m.entries()]);
    expect(migrateStorage()).toEqual({ moved: [], removed: [] });
    expect(JSON.stringify([...s.m.entries()])).toBe(after);
  });

  it('every target key starts with vp. and no token is ever copied', () => {
    expect(MIGRATIONS.every((m) => m.to.startsWith('vp.'))).toBe(true);
    expect(MIGRATIONS.flatMap((m) => m.from)).not.toContain('vc.token');
    expect(DROPPED).toContain('vc.token');
    expect(Object.values(KEYS).every((k) => k.startsWith('vp.'))).toBe(true);
  });
});
