'use strict';
// The web app served by Nest (SERVE_WEB_DIR, @nestjs/serve-static) with an SPA fallback only outside /api, and Cache-Control as
// apps/frontend/nginx.conf. No database: a one-route API next to the static module, booted through the same configureApp().
//   node --test src/auth/test/static.test.js      (needs `nest build` first)
require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Module, Controller, Get } = require('@nestjs/common');
const { NestFactory, APP_FILTER } = require('@nestjs/core');
const { ConfigModule } = require('@nestjs/config');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { PlatformExceptionFilter } = dist('common/exception.filter');
const { configureApp } = dist('common/configure-app');
const { webStaticImports } = dist('common/web-static');

class Api { hello() { return { hello: 'api' }; } }
Controller('x')(Api);
Get('hello')(Api.prototype, 'hello', Object.getOwnPropertyDescriptor(Api.prototype, 'hello'));

async function boot(dir) {
  class M {}
  Module({
    imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ FRONTEND_ORIGIN: 'http://localhost:3101' })] }), ...webStaticImports({ SERVE_WEB_DIR: dir })],
    controllers: [Api],
    providers: [{ provide: APP_FILTER, useClass: PlatformExceptionFilter }],
  })(M);
  const app = await NestFactory.create(M, { bodyParser: false, logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const get = async (p, method = 'GET') => {
    const r = await fetch(base + p, { method });
    const text = await r.text();
    return { status: r.status, headers: r.headers, text };
  };
  return { app, get };
}

function fixture(withConfig) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'p22-static-'));
  fs.mkdirSync(path.join(d, 'assets'));
  fs.writeFileSync(path.join(d, 'index.html'), '<!doctype html><html><body>SPA SHELL</body></html>');
  fs.writeFileSync(path.join(d, 'assets', 'index-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(d, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  if (withConfig) fs.writeFileSync(path.join(d, 'config.js'), 'window.__API_BASE__="/api";');
  return d;
}

test('SPA fallback and caching with config.js present', async () => {
  const dir = fixture(true);
  const { app, get } = await boot(dir);
  try {
    const root = await get('/');
    assert.equal(root.status, 200);
    assert.match(root.text, /SPA SHELL/);
    assert.equal(root.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');
    const deep = await get('/car/vin/1HGCM82633A004352');
    assert.equal(deep.status, 200);
    assert.match(deep.text, /SPA SHELL/);
    assert.equal(deep.headers.get('cache-control'), 'no-store, no-cache, must-revalidate', 'the fallback is index.html, so it is no-store too');
    const idx = await get('/index.html');
    assert.equal(idx.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');
    const cfg = await get('/config.js');
    assert.equal(cfg.status, 200);
    assert.match(cfg.text, /__API_BASE__/);
    assert.equal(cfg.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');
    const asset = await get('/assets/index-abc123.js');
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /javascript/);
    assert.equal(asset.headers.get('cache-control'), null, 'nginx sends no Cache-Control for hashed assets');
    assert.ok(asset.headers.get('etag') && asset.headers.get('last-modified'));
    const svg = await get('/favicon.svg');
    assert.equal(svg.status, 200);
    assert.equal(svg.headers.get('cache-control'), null);
    // a missing file with an extension falls back to the app, as nginx try_files does
    const missing = await get('/assets/nope-1.js');
    assert.equal(missing.status, 200);
    assert.match(missing.text, /SPA SHELL/);
    assert.equal((await get('/', 'HEAD')).status, 200);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the fallback never answers /api, and an absent config.js is a 404 (not HTML served as JavaScript)', async () => {
  const dir = fixture(false);
  const { app, get } = await boot(dir);
  try {
    const hello = await get('/api/x/hello');
    assert.equal(hello.status, 200);
    assert.deepEqual(JSON.parse(hello.text), { hello: 'api' });
    // An anonymous caller is told to sign in (re-probe c: 401 auth_required, not a 404 that reveals which routes
    // exist); what this test guards is that the app's HTML never answers under /api, whatever the status.
    for (const p of ['/api/nope', '/api/nope/deeper/still', '/api', '/api/']) {
      const r = await get(p);
      assert.equal(r.status, 401, p);
      assert.match(r.headers.get('content-type'), /json/, p);
      assert.equal(JSON.parse(r.text).code, 'auth_required', p);
      assert.doesNotMatch(r.text, /SPA SHELL/, p);
    }
    const cfg = await get('/config.js');
    assert.equal(cfg.status, 404, 'nginx: location = /config.js has no try_files');
    assert.doesNotMatch(cfg.text, /SPA SHELL/);
    const m = await get('/metrics');
    assert.equal(m.status, 404, '/metrics is not the SPA (P2.3 serves it on the service port)');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Security verify finding 'CSP allows inline scripts': the served index.html's inline scripts are hashed, 'unsafe-inline' goes.
test('page CSP: inline scripts of the served index.html are allowed by hash, not by unsafe-inline', () => {
  const ws = require(require('path').join(__dirname, '..', '..', '..', 'dist', 'common', 'web-static'));
  const html = '<html><head><script src="/config.js"></script><script>document.documentElement.dataset.theme="dark"</script></head><body><script type="module" src="/a.js"></script></body></html>';
  const csp = ws.cspForIndex(html);
  const scr = /script-src ([^;]*)/.exec(csp)[1];
  assert.ok(!/unsafe-inline/.test(scr), scr);
  const want = require('crypto').createHash('sha256').update('document.documentElement.dataset.theme="dark"').digest('base64');
  assert.ok(scr.includes(`'sha256-${want}'`), scr);
  assert.match(csp, /object-src 'none'/);
  // an inline event handler cannot be hashed: keep the old policy rather than blank the page
  assert.match(ws.cspForIndex('<link rel="stylesheet" href="x" onload="this.media=\'all\'"><script>1</script>'), /script-src 'self' 'unsafe-inline'/);
  assert.equal(ws.pageCsp({}), ws.PAGE_CSP, 'no SERVE_WEB_DIR: unchanged');
});
