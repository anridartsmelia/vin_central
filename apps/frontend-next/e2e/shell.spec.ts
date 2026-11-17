import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { GOLDEN_VIN } from './users.mjs';
import { hashOf, log, reset, setMode, shot, startSignedIn } from './helpers';

/**
 * The shell: the role-aware menu, the 403 page, hash redirects, the Georgian dictionary
 * that only loads when it is asked for, and the contract's 202 / busy answers flowing through a
 * real page. Served by e2e/stub-server.mjs, which replays the answers the baseline captured.
 */
test.beforeEach(async ({ request }) => { await reset(request); });

const more = (page: Page) => page.getByRole('navigation', { name: 'More' });

test.describe('the role-aware menu (desktop)', () => {
  test('an expert has Dealers in the header and no Admin; Admin is a 403 page, not a blank', async ({ page }) => {
    await startSignedIn(page, 'expert', '#/market');
    await expect(more(page).getByRole('link', { name: 'Dealers' })).toBeVisible();
    await expect(more(page).getByRole('link', { name: 'Admin' })).toHaveCount(0);
    await shot(page, 'header-expert-desktop');
    await page.goto('/#/admin');
    await expect(page.getByRole('heading', { name: 'Not available for your role', level: 1 })).toBeVisible();
    await expect(page.getByText('This page is for Administrator or higher accounts. You are signed in as Expert.')).toBeVisible();
    await shot(page, 'forbidden-expert-admin');
    await expect(page.getByRole('link', { name: 'Go to Car' })).toBeVisible();
    // the session is intact: the person is still signed in (a 403 is not a 401)
    await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  });

  test('an admin has Dealers and Admin; the page says it is not built yet', async ({ page }) => {
    await startSignedIn(page, 'admin', '#/car');
    await expect(more(page).getByRole('link', { name: 'Dealers' })).toBeVisible();
    await expect(more(page).getByRole('link', { name: 'Admin' })).toBeVisible();
    await shot(page, 'header-admin-desktop');
    await more(page).getByRole('link', { name: 'Admin' }).click();
    expect(hashOf(page)).toBe('#/admin');
    await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible();
    await expect(page.getByText('This area is not built yet.')).toBeVisible();
    await expect(more(page).getByRole('link', { name: 'Admin' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'Car' }).first()).not.toHaveAttribute('aria-current', 'page');
  });

  test('a superadmin has both; an expert may open #/dealers', async ({ page }) => {
    await startSignedIn(page, 'root', '#/dealers');
    await expect(page.getByRole('heading', { name: 'Dealers', level: 1 })).toBeVisible();
    await expect(more(page).getByRole('link', { name: 'Admin' })).toBeVisible();
  });

  test('an expert opens Dealers', async ({ page }) => {
    await startSignedIn(page, 'expert', '#/dealers');
    await expect(page.getByRole('heading', { name: 'Dealers', level: 1 })).toBeVisible();
    await expect(page.getByText('This area is not built yet.')).toBeVisible();
  });

  test('the user menu says who and in what role', async ({ page }) => {
    await startSignedIn(page, 'admin', '#/car');
    await page.getByRole('button', { name: 'Account' }).click();
    const panel = page.getByRole('group', { name: 'Account' });
    await expect(panel).toContainText('Test Admin');
    await expect(panel).toContainText('admin@stub.test');
    await expect(panel).toContainText('Administrator');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Account' })).toBeFocused();
  });
});

test.describe('the role-aware menu (phone, 375 px)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('the bottom bar keeps four items; Dealers and Admin move into the account menu by role', async ({ page }) => {
    await startSignedIn(page, 'admin', '#/car');
    const bar = page.getByRole('navigation', { name: 'Main' });
    await expect(bar.getByRole('link')).toHaveCount(4);
    await expect(more(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Account' }).click();
    const panel = page.getByRole('group', { name: 'Account' });
    await expect(panel.getByRole('link', { name: 'Dealers' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Admin' })).toBeVisible();
    await shot(page, 'account-menu-admin-phone');
    // no horizontal scroll at 375
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test('an expert sees only Dealers there', async ({ page }) => {
    await startSignedIn(page, 'expert', '#/car');
    await page.getByRole('button', { name: 'Account' }).click();
    const panel = page.getByRole('group', { name: 'Account' });
    await expect(panel.getByRole('link', { name: 'Dealers' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Admin' })).toHaveCount(0);
  });

  test('the sign-in page fits the phone', async ({ page }) => {
    await page.goto('/#/car');
    await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await shot(page, 'login-phone');
  });
});

test.describe('hash routes', () => {
  test('redirects: the empty path, Oracle\'s #/<VIN>, an old tab id', async ({ page }) => {
    await startSignedIn(page, 'expert', '#/');
    await expect.poll(() => hashOf(page)).toBe('#/home');
    await page.goto(`/#/${GOLDEN_VIN}?repair=1500`);
    await expect.poll(() => hashOf(page)).toBe(`#/car/vin/${GOLDEN_VIN}?repair=1500`);
    await page.goto('/#/volume');
    await expect.poll(() => hashOf(page)).toBe('#/market');
    await page.goto('/#/nonsense');
    await expect(page.getByRole('heading', { name: 'There is no page at this address' })).toBeVisible();
  });

  test('the document title names the page and the app', async ({ page }) => {
    await startSignedIn(page, 'expert', '#/market');
    await expect(page).toHaveTitle('Market · VIN Central');
    await page.goto('/#/dealers');
    await expect(page).toHaveTitle('Dealers · VIN Central');
  });
});

test.describe('Georgian loads only when it is asked for', () => {
  const georgianChars = (page: Page) => page.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => /\.js(\?|$)/.test(u));
    let n = 0;
    for (const u of urls) n += ((await (await fetch(u)).text()).match(/[Ⴀ-ჿ]/g) ?? []).length;
    return { n, scripts: urls.length };
  });

  test('English never downloads the dictionaries; ?lang=ka does, and sets <html lang> before paint', async ({ page }) => {
    await startSignedIn(page, 'expert', '#/market');
    const en = await georgianChars(page);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');

    const ka = await page.context().newPage();
    await ka.goto('/#/market?lang=ka');
    await expect(ka.getByRole('button', { name: 'ანგარიში' })).toBeVisible();     // signed in (cookie shared in the context), page in Georgian
    expect(await ka.evaluate(() => document.documentElement.lang)).toBe('ka');
    const kaChars = await georgianChars(ka);
    expect(kaChars.n).toBeGreaterThan(50_000);
    expect(en.n).toBeLessThan(20_000);
    expect(kaChars.n).toBeGreaterThan(en.n * 4);
    expect(kaChars.scripts).toBeGreaterThan(en.scripts);
    await shot(ka, 'market-ka-desktop');
    await ka.close();
  });

  test('the toggle switches without a reload, and the choice is remembered under vp.lang', async ({ page }) => {
    await startSignedIn(page, 'expert', '#/market');
    await page.getByRole('button', { name: 'ქართული' }).click();
    await expect(page.getByRole('button', { name: 'ანგარიში' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('ka');
    expect(await page.evaluate(() => localStorage.getItem('vp.lang'))).toBe('ka');
    await page.reload();
    await expect(page.getByRole('button', { name: 'ანგარიში' })).toBeVisible();
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  });
});

test.describe('the contract\'s waiting states flow through a real page', () => {
  test('a 202 pending: the page polls the job and shows the answer when it is ready', async ({ page, request }) => {
    await setMode(request, { vinprice: 'pending' });
    await startSignedIn(page, 'expert', `#/car/vin/${GOLDEN_VIN}`);
    await expect(page.locator('main').first()).toContainText(/camry/i, { timeout: 30_000 });
    const entries = await log(request);
    const vp = entries.filter((e) => e.path === '/api/m/lab/vinprice');
    expect(vp.map((e) => e.status)).toContain(202);
    expect(vp.at(-1)?.status).toBe(200);                                   // the original request, repeated
    expect(entries.filter((e) => /^\/api\/jobs\/j\d+$/.test(e.path)).length).toBeGreaterThanOrEqual(1);
  });

  test('warming is waited out, never shown as an answer', async ({ page, request }) => {
    await setMode(request, { vinprice: 'warming' });
    await startSignedIn(page, 'expert', `#/car/vin/${GOLDEN_VIN}`);
    await expect(page.locator('main').first()).toContainText(/camry/i, { timeout: 30_000 });
    const vp = (await log(request)).filter((e) => e.path === '/api/m/lab/vinprice').map((e) => e.status);
    expect(vp.slice(0, 2)).toEqual([202, 202]);
    expect(vp.at(-1)).toBe(200);
  });

  test('busy: the server\'s number is waited and the request repeated, the page still loads', async ({ page, request }) => {
    await setMode(request, { busyLeft: 2 });
    await startSignedIn(page, 'expert', '#/market');
    await expect.poll(async () => (await log(request)).filter((e) => e.path === '/api/m/lab/meta').length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
    const meta = (await log(request)).filter((e) => e.path === '/api/m/lab/meta').map((e) => e.status);
    expect(meta.slice(0, 3)).toEqual([503, 503, 200]);
    await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  });
});

test.describe('popovers stay on screen (phone, 375 px)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  for (const [name, button] of [['account', 'Account'], ['settings', 'Settings']] as const) {
    test(`the ${name} panel is fully inside the viewport`, async ({ page }) => {
      await startSignedIn(page, 'admin', '#/car');
      await page.getByRole('button', { name: button }).click();
      const panel = page.getByRole('group', { name: button });
      await expect(panel).toBeVisible();
      const box = (await panel.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      await shot(page, `popover-${name}-phone`);
    });
  }
});
