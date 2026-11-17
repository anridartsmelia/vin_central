/* tools/demo/demo-e2e.js - every screen of the running demo, per role, in a real headless browser. HOST ONLY.
 *
 *   NODE_PATH=<node_modules with playwright-core> CHROME=<chromium> node demo-e2e.js <base url> <cred dir> <shot dir> [roles]
 *   <cred dir> holds <role>.env files (EMAIL=/PASSWORD=, mode 600) written by test-user.js; roles default expert,admin,superadmin.
 * For each role: sign in through the form, open every route, record every /api answer, and check the key screens
 * (golden Camry priced on the Car page, vehicles list, a dealer profile, admin users, the ops iframe).
 * An /api answer >= 400 is a failure, except 403 for an expert (admin-only data) and the 401 of /auth/me before sign-in.
 * Prints statuses and counts only; never a password or a cookie.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const [base, credDir, shots, rolesArg] = process.argv.slice(2);
const ROLES = (rolesArg || 'expert,admin,superadmin').split(',');
const VIN = '4T1BF1FK2EU336816';
const RANK = { expert: 1, admin: 2, superadmin: 3 };
const ADMIN_SECTIONS = ['users', 'settings', 'spend', 'workers', 'discovery', 'layout', 'tools', 'activity', 'history'];
// [hash, minimum role, label]
const ROUTES = [
  ['#/home', 'expert'], ['#/about', 'expert'], ['#/car', 'expert'],
  [`#/car/vin/${VIN}`, 'expert', 'car-golden'],
  [`#/car/vin/${VIN}/facts`, 'expert'], [`#/car/vin/${VIN}/ai`, 'expert'],
  ['#/car/list', 'expert', 'vehicles'], ['#/car/ai', 'admin'],
  ['#/market', 'expert'], ['#/market/listings', 'expert'], ['#/signals', 'expert'], ['#/learn', 'expert'],
  ['#/dealers', 'expert', 'dealers'], ['DEALER', 'expert', 'dealer-profile'], ['#/dealers/segments', 'expert'], ['#/dealers/eval', 'expert'],
  ['#/admin', 'admin'], ...ADMIN_SECTIONS.map((s) => [`#/admin/${s}`, 'admin', s === 'users' ? 'admin-users' : undefined]),
  ['#/admin/collect', 'expert'],
  ['#/admin/ops', 'admin', 'ops'], ['#/admin/ops/outcomes', 'admin', 'ops-outcomes'], ['#/admin/ops/status', 'admin'],
  ['#/vehicles', 'expert'], ['#/myauto', 'expert'], [`#/${VIN}`, 'expert'],
];

let fails = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const bad = (m) => { console.log(`  FAIL  ${m}`); fails++; };
const note = (m) => console.log(`  note  ${m}`);
const readCred = (f) => Object.fromEntries(fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => [l.split('=')[0], l.split('=').slice(1).join('=')]));

async function settle(page, ms = 1500) {
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

async function runRole(browser, role) {
  console.log(`== role ${role}`);
  const cred = readCred(path.join(credDir, `${role}.env`));
  const ctx = await browser.newContext({ viewport: { width: Number(process.env.VW || 1280), height: Number(process.env.VH || 860) }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  const calls = []; const errors = [];
  let where = 'login';
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) calls.push({ where, method: r.request().method(), path: u.pathname, status: r.status() });
  });
  page.on('pageerror', (e) => errors.push(`${where}: ${String(e && e.message || e).slice(0, 160)}`));
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.locator('input[name="email"]').fill(cred.EMAIL);
  await page.locator('input[name="password"]').fill(cred.PASSWORD);
  await page.locator('button[type="submit"]').click();
  try {
    await page.waitForSelector('input[name="password"]', { state: 'detached', timeout: 20000 }); // not waitForFunction: the page CSP has no unsafe-eval
    ok(`${role}: signed in through the form; landed on ${await page.evaluate(() => location.hash)}`);
  } catch (_) { bad(`${role}: still on the login form`); await ctx.close(); return; }
  await settle(page);
  const menu = (await page.locator('header').allInnerTexts()).join(' ').replace(/\s+/g, ' ').slice(0, 200);
  ok(`${role}: header "${menu}"`);

  for (const [hash0, minRole, label] of ROUTES) {
    let hash = hash0;
    if (hash0 === 'DEALER') {
      const r = await page.request.get(base + '/api/dealers?size=1&sort=-score');
      const id = r.ok() ? (await r.json()).items?.[0]?.dealer_id : null;
      if (!id) { bad(`${role}: no dealer id from /api/dealers (${r.status()})`); continue; }
      hash = `#/dealers/${encodeURIComponent(id)}`;
      // D7: staff logins reach admin and superadmin only, in the API as well as on screen.
      const meta = await (await page.request.get(base + '/api/dealers/meta')).json();
      const prof = JSON.stringify(await (await page.request.get(`${base}/api/dealers/${encodeURIComponent(id)}`)).json());
      const nMan = (meta.managers || []).length, hasLogin = prof.includes('manager_login');
      if (role === 'expert') (nMan === 0 && !hasLogin ? ok : bad)(`expert: dealers API hides staff logins (meta.managers ${nMan}, manager_login in profile ${hasLogin})`);
      else ok(`${role}: dealers API shows staff logins (meta.managers ${nMan}, manager_login in profile ${hasLogin})`);
    }
    where = hash;
    const allowed = RANK[role] >= RANK[minRole];
    const before = calls.length;
    await page.goto(`${base}/${hash}${process.env.KA ? (hash.includes('?') ? '&' : '?') + 'lang=ka' : ''}`);
    await settle(page, label === 'car-golden' ? 500 : 1200);
    let detail = '';
    try {
      if (label === 'car-golden') {
        await page.waitForSelector('h1.car-title', { timeout: 90000 });
        const t = (await page.locator('.car-page').innerText()).replace(/\s+/g, ' ');
        const money = (t.match(/\$\s?[\d,]+/g) || []).slice(0, 4).join(' ');
        money ? ok(`${role}: golden Camry priced: "${(await page.locator('h1.car-title').innerText()).trim()}" ${money}`) : bad(`${role}: Car page shows no $ amount`);
        detail = t.slice(0, 160);
      } else if (label === 'vehicles') {
        await page.waitForSelector('.vc-legacy', { timeout: 20000 });
        await page.waitForTimeout(1500);
        const t = (await page.locator('main, .vc-legacy').first().innerText()).replace(/\s+/g, ' ');
        const m = t.match(/7,?\d{3}|\d{1,3}(,\d{3})+/);
        m ? ok(`${role}: vehicles list shows ${m[0]}`) : bad(`${role}: vehicles list shows no count`);
      } else if (label === 'dealer-profile') {
        await page.waitForTimeout(1500);
        const t = (await page.locator('.vc-legacy').first().innerText()).replace(/\s+/g, ' ');
        t.length > 200 ? ok(`${role}: dealer profile ${hash} rendered (${t.length} chars)`) : bad(`${role}: dealer profile thin: "${t.slice(0, 120)}"`);
        const login = /Manager/.test(t);
        if (role === 'expert' && login) bad('expert sees a Manager fact on the dealer profile');
      } else if (label === 'admin-users' && allowed) {
        await page.waitForTimeout(1000);
        const rows = await page.locator('.vc-legacy select').count();
        rows > 0 ? ok(`${role}: admin users list has ${rows} user cards with a role select`) : bad(`${role}: admin users list empty`);
      } else if ((label === 'ops' || label === 'ops-outcomes') && allowed) {
        const fr = page.locator('iframe').first();
        await fr.waitFor({ timeout: 20000 });
        const frame = await (await fr.elementHandle()).contentFrame();
        await frame.waitForLoadState('load', { timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(2500);
        const ft = (await frame.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
        ft.length > 50 ? ok(`${role}: ops iframe ${hash} loaded (${ft.length} chars: "${ft.slice(0, 60)}")`) : bad(`${role}: ops iframe ${hash} empty`);
      }
    } catch (e) { bad(`${role}: ${hash}: ${String(e.message || e).split('\n')[0].slice(0, 160)}`); }
    const mine = calls.slice(before);
    // 429 concurrency_limited is retried by the client (kit/http.ts), so it is a note, not a failure.
    const n429 = mine.filter((c) => c.status === 429).length;
    if (n429) note(`${role}: ${hash}: ${n429} answer(s) 429 concurrency_limited (the client retries GETs)`);
    const badCalls = mine.filter((c) => c.status >= 400 && c.status !== 429 && !(c.status === 403 && role === 'expert'));
    const h1 = (await page.locator('h1').first().innerText().catch(() => '')).trim().slice(0, 60);
    const landed = await page.evaluate(() => location.hash);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 2) note(`${role}: ${hash}: page is ${over}px wider than the window (horizontal scroll)`);
    const refused = !allowed && mine.every((c) => c.status < 400 || c.status === 403);
    const summary = `${mine.length} api call(s)${mine.length ? ' [' + [...new Set(mine.map((c) => c.status))].join(',') + ']' : ''}; h1 "${h1}"${landed !== hash ? ` -> ${landed}` : ''}`;
    if (badCalls.length) bad(`${role}: ${hash}: ${badCalls.map((c) => `${c.method} ${c.path} ${c.status}`).slice(0, 5).join('; ')}`);
    else if (!allowed) (refused ? ok : bad)(`${role}: ${hash} (not for this role): ${summary}`);
    else ok(`${role}: ${hash}: ${summary}`);
    if (detail) note(detail);
    const shot = hash.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'root';
    await page.screenshot({ path: path.join(shots, `${role}-${shot}.png`) }).catch(() => {});
  }
  where = 'logout';
  const r = await page.request.post(base + '/api/auth/logout', { headers: { 'X-VC-Csrf': '1' } });
  r.ok() ? ok(`${role}: logout ${r.status()}`) : bad(`${role}: logout ${r.status()}`);
  if (errors.length) note(`${role}: ${errors.length} page error(s): ${errors.slice(0, 4).join(' | ')}`);
  const total = calls.length, sts = {};
  for (const c of calls) sts[c.status] = (sts[c.status] || 0) + 1;
  ok(`${role}: ${total} api calls in all, by status ${JSON.stringify(sts)}`);
  await ctx.close();
}

(async () => {
  fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  for (const role of ROLES) await runRole(browser, role);
  await browser.close();
  console.log(`== demo e2e: ${fails === 0 ? 'ALL OK' : fails + ' failure(s)'}; screenshots in ${shots}`);
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error(`demo-e2e: ${String(e && e.message || e).slice(0, 300)}`); process.exit(1); });
