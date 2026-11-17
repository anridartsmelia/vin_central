import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The folder rules of the plan (section 6) and of kit/README.md, as tests. */
const SRC = fileURLToPath(new URL('../src', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const specs = (f: string) => [...code(f).matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]);
const ts = (dir: string) => walk(dir).filter((f) => /\.(tsx?|css)$/.test(f));

describe('src/kit imports only from src/kit (and packages)', () => {
  it('no relative import leaves the kit', () => {
    const bad: string[] = [];
    for (const f of ts(join(SRC, 'kit'))) {
      for (const s of specs(f)) {
        if (!s.startsWith('.')) continue;
        const target = resolve(dirname(f), s);
        if (!target.startsWith(join(SRC, 'kit'))) bad.push(`${relative(SRC, f)} -> ${s}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('the rename from src/shared', () => {
  it('there is no src/shared, and nothing imports it', () => {
    expect(existsSync(join(SRC, 'shared'))).toBe(false);
    const bad = ts(SRC).filter((f) => specs(f).some((s) => /(^|\/)shared(\/|$)/.test(s) && !/i18n\/ka\/shared$/.test(s) && !/\.\/ka\/shared$/.test(s)));
    expect(bad.map((f) => relative(SRC, f))).toEqual([]);
  });
});

describe('browser storage', () => {
  it('only kit/storage.ts names localStorage or sessionStorage (the checker enforces it too)', () => {
    const bad = walk(SRC).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(join('kit', 'storage.ts')) && /\b(localStorage|sessionStorage)\b/.test(code(f)));
    expect(bad.map((f) => relative(SRC, f))).toEqual([]);
  });
  it('no Authorization header and no token handling in the app code', () => {
    const bad = walk(SRC).filter((f) => /\.tsx?$/.test(f) && /Authorization|Bearer|accessToken/.test(code(f)));
    expect(bad.map((f) => relative(SRC, f))).toEqual([]);
  });
});

describe('DevOps-owned files', () => {
  it('exist next to package.json (their content is compared with apps/frontend by tools/ci/P2.9.sh)', () => {
    for (const f of ['Dockerfile', 'nginx.conf', '.dockerignore', '.gitlab-ci.yml', 'docker-entrypoint.d/40-vin-config.sh', 'public/config.js']) {
      expect(existsSync(join(ROOT, f)), f).toBe(true);
    }
  });
  it('the Dockerfile builds with `npm run build` and the build writes dist/', () => {
    expect(readFileSync(join(ROOT, 'Dockerfile'), 'utf8')).toContain('npm run build');
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts.build).toBe('tsc -b && vite build');
  });
  it('index.html loads /config.js before the bundle, as DevOps\'s entrypoint expects', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(html.indexOf('/config.js')).toBeGreaterThan(-1);
    expect(html.indexOf('/config.js')).toBeLessThan(html.indexOf('/src/main.tsx'));
  });
});
