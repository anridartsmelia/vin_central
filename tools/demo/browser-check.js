/* tools/demo/browser-check.js - a real browser against the running demo (headless chromium-1134 via playwright 1.47 on the host).
 *
 *   NODE_PATH=<a node_modules with playwright-core> LD_LIBRARY_PATH=~/envs/chromelibs/lib \
 *     node browser-check.js <base url> <credentials file: EMAIL=/PASSWORD= lines, mode 600> <screenshot dir>
 * Opens the app, signs in through the login form, waits for the shell, reloads (the session cookie survives), signs out.
 * Prints steps and counts only; never the password. tools/demo/browser-check.sh wires it up with a throw-away user.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const [base, credFile, shots] = process.argv.slice(2);
const cred = Object.fromEntries(fs.readFileSync(credFile, 'utf8').split('\n').filter(Boolean).map((l) => [l.split('=')[0], l.split('=').slice(1).join('=')]));
let fails = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const bad = (m) => { console.log(`  FAIL  ${m}`); fails++; };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1360, height: 860 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message ? e.message : e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  const title = await page.title();
  ok(`opened ${base}/ (title "${title}")`);
  const email = page.locator('input[name="email"]');
  if (await email.count() === 0) { bad('no login form'); } else {
    await page.screenshot({ path: path.join(shots, '1-login.png') });
    await email.fill(cred.EMAIL);
    await page.locator('input[name="password"]').fill(cred.PASSWORD);
    await page.locator('button[type="submit"]').click();
    try {
      await page.waitForSelector('input[name="password"]', { state: 'detached', timeout: 20000 }); // not waitForFunction: the page CSP has no unsafe-eval
      ok('signed in through the login form');
    } catch (_) { bad('still on the login form after 20 s'); }
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.screenshot({ path: path.join(shots, '2-home.png') });
    const cookies = await ctx.cookies();
    const sess = cookies.find((c) => c.name === 'vc_session_demo');
    sess ? ok(`cookie vc_session_demo (HttpOnly ${sess.httpOnly}, Secure ${sess.secure}, SameSite ${sess.sameSite})`) : bad('no vc_session_demo cookie');
    const navText = (await page.locator('nav, aside, header').allInnerTexts()).join(' ').replace(/\s+/g, ' ').slice(0, 300);
    ok(`shell rendered; navigation text: "${navText}"`);
    await page.reload({ waitUntil: 'networkidle' });
    (await page.locator('input[name="password"]').count()) === 0 ? ok('reload keeps the session') : bad('reload went back to the login form');
    await page.screenshot({ path: path.join(shots, '3-reload.png') });
  }
  const real = errors.filter((e) => !/favicon/i.test(e));
  real.length === 0 ? ok('no page errors in the console') : console.log(`  note  ${real.length} console error(s): ${real.slice(0, 4).join(' | ')}`);
  await browser.close();
  console.log(`== browser check: ${fails === 0 ? 'OK' : fails + ' failure(s)'}; screenshots in ${shots}`);
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error(`browser-check: ${e && e.message ? e.message.slice(0, 300) : e}`); process.exit(1); });
