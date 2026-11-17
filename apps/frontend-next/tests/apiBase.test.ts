import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAB_LEGACY_ROUTES, apiBase, apiUrl, labUrl, mUrl, serverUrl, toGatewayUrl } from '../src/kit/apiBase';

/** The three route helpers and the adapter for the Lab's old names (kit/apiBase.ts). */
function config(apiBaseUrl?: string) {
  vi.stubGlobal('window', { __VIN_CONFIG__: apiBaseUrl === undefined ? undefined : { apiBaseUrl } });
}
afterEach(() => vi.unstubAllGlobals());

describe('the base', () => {
  it('defaults to /api and trims a trailing slash', () => {
    expect(apiBase()).toBe('/api');
    config('/api/');
    expect(apiBase()).toBe('/api');
    config('');
    expect(apiBase()).toBe('/api');
  });
  it('helpers: Nest, gateway, Lab', () => {
    config('/api');
    expect(apiUrl('/auth/me')).toBe('/api/auth/me');
    expect(apiUrl('jobs/j1')).toBe('/api/jobs/j1');
    expect(mUrl('/models')).toBe('/api/m/models');
    expect(labUrl('/vinprice')).toBe('/api/m/lab/vinprice');
  });
  it('follows a configured absolute base (another host, FRONTEND_ORIGIN on the API)', () => {
    config('https://vin-central-api-test.caucasusauto.com/api');
    expect(apiUrl('/auth/me')).toBe('https://vin-central-api-test.caucasusauto.com/api/auth/me');
    expect(labUrl('/meta')).toBe('https://vin-central-api-test.caucasusauto.com/api/m/lab/meta');
  });
});

describe('toGatewayUrl: the Lab\'s old names through the gateway', () => {
  it.each([
    ['/api/vinprice?vin=X&lang=en', '/api/m/lab/vinprice?vin=X&lang=en'],
    ['/api/vinprice/estimate?make=TOYOTA', '/api/m/lab/vinprice/estimate?make=TOYOTA'],
    ['/api/price/units?min_sales=80', '/api/m/lab/price/units?min_sales=80'],
    ['/api/ai/evidence?grain=unit', '/api/m/lab/ai/evidence?grain=unit'],
    ['/api/emerging/matrix?asof=2026-10-12', '/api/m/lab/emerging/matrix?asof=2026-10-12'],
    ['/api/health', '/api/m/lab/health'],
    ['/api/models', '/api/m/models'],
    ['/api/models/resale.blend?live=true', '/api/m/models/resale.blend?live=true'],
    ['/api/glossary', '/api/m/glossary'],
  ])('%s -> %s', (from, to) => {
    expect(toGatewayUrl(from)).toBe(to);
  });

  it.each([
    '/api/auth/me', '/api/ai/assessments', '/api/ai/assessments/12/feedback', '/api/vehicles?q=1G1', '/api/jobs/j12',
    '/api/m/lab/meta', '/api/m/models', '/api/m/ops/monitor', 'https://elsewhere.example/api/vinprice', '/not-api/x',
  ])('leaves %s alone', (u) => {
    expect(toGatewayUrl(u)).toBe(u);
  });

  it('is idempotent', () => {
    for (const r of LAB_LEGACY_ROUTES) {
      const once = toGatewayUrl('/api/' + r + '?a=1');
      expect(toGatewayUrl(once)).toBe(once);
    }
  });

  it('re-bases onto a configured base', () => {
    config('https://x.example/api');
    expect(toGatewayUrl('/api/vinprice?vin=X')).toBe('https://x.example/api/m/lab/vinprice?vin=X');
    expect(toGatewayUrl('/api/auth/me')).toBe('https://x.example/api/auth/me');
  });

  it('knows exactly the 26 Lab routes of the route policy', () => {
    expect(LAB_LEGACY_ROUTES).toHaveLength(26);
    expect(new Set(LAB_LEGACY_ROUTES).size).toBe(26);
  });
});

describe('serverUrl (a path the server wrote into a body)', () => {
  it('same origin: unchanged', () => {
    config('/api');
    expect(serverUrl('/api/jobs/j7')).toBe('/api/jobs/j7');
  });
  it('another host: attached to it', () => {
    config('https://api.example.com/api');
    expect(serverUrl('/api/jobs/j7')).toBe('https://api.example.com/api/jobs/j7');
    expect(serverUrl('https://other.example/x')).toBe('https://other.example/x');
  });
});
