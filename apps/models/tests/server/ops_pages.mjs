// The rewritten legacy ops pages load in headless chromium and every fetch they make resolves 200 through the gateway path.
// RUNS ON THE GPU HOST ONLY (node 22 from ~/envs/apps, playwright-core 1.47.0 with the chromium-1134 already in ~/.cache/ms-playwright,
// LD_LIBRARY_PATH=~/envs/chromelibs/lib). Run by tools/ci/P2.6.sh against the running stage app (127.0.0.1:8199).
//
// There is no Nest gateway on stage yet (it was built in parallel), so this test IS a minimal gateway: the page is served from a fake origin
// (http://stage-gateway.test, nothing listens there) and every request is answered by playwright's route handler, which does what the real gateway
// does for these routes: strip "/api", sign a fresh 60 s ES256 assertion for an ADMIN (Node crypto, dsaEncoding ieee-p1363: the recipe Nest uses,
// so this also proves a Node-signed token is accepted by the Python verifier), forward to 127.0.0.1:8199 with X-Request-Id, relay status, headers and body.
// Any request the page makes to ANY other origin (the old Demand Lab on :5173, a root-relative /api/overview that would reach Nest's own /api/*)
// is recorded as a violation and aborted.
//
// To reuse this file with the real gateway: set GATEWAY=http://localhost:3101 and COOKIE='vc_session_stage=<jwt>' and the route handler is not
// installed (the browser talks to the real server and the check is the same).
//
// Env: ASSERTION_PRIVATE_KEY, ASSERTION_KID (stage-api.env, passed by the wrapper, never printed), OUT (directory for screenshots), PW (playwright-core dir).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(process.env.PW || '.', 'node_modules', 'playwright-core'));

const ORIGIN = process.env.GATEWAY || 'http://stage-gateway.test';
const FAKE = !process.env.GATEWAY;
const EVIL = 'http://evil.test';
const APP = 'http://127.0.0.1:8199';
const OUT = process.env.OUT || '.';
const SCOPES = { admin: ['models:read', 'ops:read', 'vin:read'] };
let fails = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok:  ' : 'FAIL:'} ${name}${detail ? `   (${detail})` : ''}`); if (!ok) fails++; };

const b64u = (x) => Buffer.from(x).toString('base64url');
let privateKey = null;
if (FAKE) {
  if (!process.env.ASSERTION_PRIVATE_KEY || !process.env.ASSERTION_KID) { console.error('ASSERTION_PRIVATE_KEY and ASSERTION_KID are required'); process.exit(2); }
  privateKey = crypto.createPrivateKey(Buffer.from(process.env.ASSERTION_PRIVATE_KEY, 'base64'));
}
function sign(rid, role = 'admin') {
  const now = Math.floor(Date.now() / 1000);
  const kid = process.env.ASSERTION_KID;
  const input = b64u(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid })) + '.' + b64u(JSON.stringify({
    iss: 'vin-nest', aud: 'vin-models', sub: '7', email: 'p26-browser@example.test', role, scopes: SCOPES[role], rid, iat: now, exp: now + 60, kid }));
  return input + '.' + b64u(crypto.sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }));
}

const seen = [];        // {url, status, ms}
const violations = [];  // requests the page must not make
const consoleErrors = [];

async function gateway(route) {
  const req = route.request();
  const u = new URL(req.url());
  if (u.origin !== ORIGIN) {
    // the host page for the framing test is served by the test itself; everything else is a violation
    if (u.origin === EVIL && u.pathname === '/host.html') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>other site</title><iframe id="f" src="${ORIGIN}/api/m/ops/legacy/"></iframe>` });
    }
    violations.push(req.url());
    return route.abort('blockedbyclient');
  }
  if (u.pathname === '/host.html') {
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>shell</title><iframe id="f" src="/api/m/ops/legacy/"></iframe>' });
  }
  if (!u.pathname.startsWith('/api/')) { violations.push(req.url()); return route.fulfill({ status: 404, body: 'no such route' }); }
  const rid = crypto.randomUUID();
  const t0 = Date.now();
  const r = await fetch(APP + u.pathname.slice(4) + u.search, { method: req.method(), headers: { 'X-Platform-Identity': sign(rid), 'X-Request-Id': rid } });
  const body = Buffer.from(await r.arrayBuffer());
  seen.push({ url: u.pathname + u.search, status: r.status, ms: Date.now() - t0 });
  const headers = {};
  r.headers.forEach((v, k) => { if (!['content-length', 'transfer-encoding', 'content-encoding', 'connection'].includes(k)) headers[k] = v; });
  return route.fulfill({ status: r.status, headers, body });
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
});
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (process.env.COOKIE) {
    const [name, value] = process.env.COOKIE.split('=');
    await ctx.addCookies([{ name, value, url: ORIGIN }]);
  }
  if (FAKE) await ctx.route('**/*', gateway);
  const watch = (page) => {
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${page.url()} :: ${m.text()}`); });
    page.on('pageerror', (e) => consoleErrors.push(`${page.url()} :: pageerror ${e.message}`));
  };

  // ---------------------------------------------------------------------------------------------------- monitor page
  console.log('\n== the monitor page');
  let page = await ctx.newPage();
  watch(page);
  const resp = await page.goto(`${ORIGIN}/api/m/ops/legacy/`, { waitUntil: 'networkidle' });
  check('the page loads (200)', resp.status() === 200, String(resp.status()));
  check('content type is HTML with a frame policy', /text\/html/.test(resp.headers()['content-type'] || '') && /frame-ancestors 'self'/.test(resp.headers()['content-security-policy'] || ''));
  await page.waitForFunction(() => document.querySelectorAll('.card').length > 0, null, { timeout: 15000 }).catch(() => {});
  const text1 = await page.evaluate(() => document.body.innerText);
  check('the page rendered its cards from the overview (no "cannot reach the API")', !/cannot reach the API/i.test(text1) && /Snapshot|Training|Pipeline/i.test(text1), text1.slice(0, 120).replace(/\n/g, ' | '));
  const monReq = seen.filter((s) => s.url.startsWith('/api/m/ops/monitor'));
  check('it fetched /api/m/ops/monitor and got 200', monReq.length >= 1 && monReq.every((s) => s.status === 200), JSON.stringify(monReq.slice(0, 2)));
  const dl = await page.evaluate(() => { const a = document.getElementById('dl'); return a ? { href: a.getAttribute('href'), target: a.getAttribute('target') } : null; });
  check('the Demand Lab link points at the new app (#/market) and opens in the top window', dl && dl.href === '/#/market' && dl.target === '_top', JSON.stringify(dl));
  const nav = await page.evaluate(() => [...document.querySelectorAll('nav.nav a')].map((a) => a.getAttribute('href')));
  check('the nav links stay under /api/m/ops/legacy/', nav.length === 2 && nav.every((h) => h.startsWith('/api/m/ops/legacy/')), JSON.stringify(nav));
  await page.screenshot({ path: path.join(OUT, 'ops-monitor.png'), fullPage: true });

  // ---------------------------------------------------------------------------------------------------- follow the nav to the outcomes page
  console.log('\n== the outcomes page (reached by the page\'s own nav link)');
  await Promise.all([page.waitForURL(/legacy\/outcomes/), page.click('nav.nav a:nth-child(2)')]);
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !/loading|computing/i.test(document.body.innerText.slice(0, 3000)) || document.querySelectorAll('table').length > 0, null, { timeout: 30000 }).catch(() => {});
  const text2 = await page.evaluate(() => document.body.innerText);
  const outReq = seen.filter((s) => s.url.startsWith('/api/m/ops/outcomes') || s.url.startsWith('/api/m/ops/policy'));
  check('the outcomes page fetched tags, policy and a tag document, all 200', outReq.some((s) => s.url.startsWith('/api/m/ops/outcomes/tags')) && outReq.some((s) => s.url.startsWith('/api/m/ops/policy')) &&
    outReq.some((s) => s.url.startsWith('/api/m/ops/outcomes?tag=')) && outReq.every((s) => s.status === 200), JSON.stringify(outReq));
  const state2 = await page.evaluate(() => (typeof S !== 'undefined' ? S.state : 'no S'));
  check("the outcomes page reached its 'ready' state (not offline, error, computing or notags)", state2 === 'ready', `state ${state2}: ${text2.slice(0, 120).replace(/\n/g, ' | ')}`);
  check('the page stayed on its own path after it set ?tag= (history.replaceState)', /\/api\/m\/ops\/legacy\/outcomes\?tag=/.test(page.url()), page.url());
  await page.screenshot({ path: path.join(OUT, 'ops-outcomes.png'), fullPage: true });
  await page.goto(page.url(), { waitUntil: 'networkidle' });
  check('reloading that URL loads the outcomes page again (it did not turn into the monitor page)', /legacy\/outcomes/.test(page.url()) && /Outcomes/i.test(await page.title() + await page.evaluate(() => document.body.innerText.slice(0, 400))));

  // ---------------------------------------------------------------------------------------------------- framing
  console.log('\n== framing: the shell may embed the page, another site may not');
  const shell = await ctx.newPage();
  watch(shell);
  await shell.goto(`${ORIGIN}/host.html`, { waitUntil: 'networkidle' });
  await shell.waitForTimeout(1500);
  const child = shell.frames().find((f) => f !== shell.mainFrame());
  const inner = child ? await child.evaluate(() => document.title + ' | ' + document.body.innerText.slice(0, 60)).catch(() => 'unreadable') : 'no frame';
  check('the same-origin shell embeds the page in an iframe and it renders', child && /training monitor/i.test(inner), inner.replace(/\n/g, ' '));
  const other = await ctx.newPage();
  await other.goto(`${EVIL}/host.html`, { waitUntil: 'load' });
  await other.waitForTimeout(1500);
  const child2 = other.frames().find((f) => f !== other.mainFrame());
  check('another origin cannot frame it (frame-ancestors \'self\')', !child2 || /chrome-error|about:blank/.test(child2.url()), child2 ? child2.url() : 'no frame');

  // ---------------------------------------------------------------------------------------------------- summary
  console.log('\n== what the pages did');
  const bad = seen.filter((s) => s.status !== 200);
  check(`every fetch resolved 200 (${seen.length} gateway requests: ${[...new Set(seen.map((s) => s.url.split('?')[0]))].join(', ')})`, bad.length === 0, JSON.stringify(bad));
  check('no request left the gateway origin or went to a root-relative /api/* that is not ours', violations.length === 0, JSON.stringify(violations));
  const ce = consoleErrors.filter((e) => !/Failed to load resource.*frame-ancestors|Refused to frame/i.test(e));
  check('no console error and no page error (a CSP that blocks the page\'s own script would show here)', ce.length === 0, JSON.stringify(ce.slice(0, 3)));
  const refused = consoleErrors.some((e) => /Refused to frame|frame-ancestors/i.test(e));
  console.log(`   note: the cross-origin framing refusal was ${refused ? 'also reported in the console' : 'seen as a failed frame navigation'}`);
  fs.writeFileSync(path.join(OUT, 'ops-pages.json'), JSON.stringify({ seen, violations, consoleErrors }, null, 1));
} finally {
  await browser.close();
}
console.log(`\nops_pages: ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'}`);
process.exit(fails === 0 ? 0 : 1);
