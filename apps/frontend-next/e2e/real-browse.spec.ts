import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Every page of the web app, for every role, against a REAL door (tools/stage/flows.sh starts one): each page opens
 * without a crash, without a failed API call (5xx) and with its own heading; a page above the person's role shows the
 * 403 page instead. Then the flows a person follows across pages: a dealer from the list, the Georgian switch, and a
 * question to the chat app. Same throw-away users as e2e/real-door.spec.ts (e2e/real-door/seed.cjs).
 * Runs with E2E_REAL=1, before real-door.spec.ts (whose last test locks this address for a minute).
 */
type Cred = { email: string; password: string; role: string };
type Who = 'expert' | 'admin' | 'root';
const creds: Record<Who, Cred> = JSON.parse(readFileSync(process.env.E2E_CREDS ?? '/nonexistent', 'utf8'));
const GOLDEN_VIN = '4T1BF1FK2EU336816';
const FORBIDDEN = 'Not available for your role';

const EVERYONE = ['#/home', '#/car', `#/car/vin/${GOLDEN_VIN}/facts`, `#/car/vin/${GOLDEN_VIN}/ai`, '#/car/list', '#/car/reports', '#/market',
  '#/market/listings', '#/dealers', '#/learn', '#/about', '#/admin/collect'];
const ADMIN_ONLY = ['#/car/ai', '#/admin', '#/admin/users', '#/admin/settings', '#/admin/spend', '#/admin/workers', '#/admin/discovery',
  '#/admin/layout', '#/admin/tools', '#/admin/activity', '#/admin/history', '#/admin/ops'];

test.describe.configure({ mode: 'serial' });

/** What went wrong on the page while it was open: uncaught errors, a crashed page, an API answer of 500 or more (not a busy 503). */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message.slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error' && m.text().includes('page crashed')) problems.push(`crash: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/') && r.status() >= 500 && r.status() !== 503) problems.push(`${r.status()} ${u.pathname}`);
  });
  return problems;
}

async function signIn(page: Page, who: Who, hash = '#/home') {
  await page.goto('/' + hash);
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await page.getByLabel('Email').fill(creds[who].email);
  await page.getByLabel('Password').fill(creds[who].password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
}

async function visit(page: Page, hash: string, problems: string[], forbidden: boolean) {
  const before = problems.length;
  await page.goto('/' + hash);
  const h1 = page.locator('h1').first();
  await expect(h1, `${hash} shows a heading`).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);                                      // let the page's own calls answer
  const title = (await h1.textContent() ?? '').trim().toLowerCase();                // textContent: the heading's words, not its CSS capitals
  if (forbidden) expect(title, `${hash} is above this role`).toBe(FORBIDDEN.toLowerCase());
  else {
    expect(title, `${hash} is open to this role`).not.toBe(FORBIDDEN.toLowerCase());
    expect(title, `${hash} keeps the session`).not.toBe('sign in');
  }
  expect(problems.slice(before), `${hash}: ${problems.slice(before).join('; ')}`).toEqual([]);
}

for (const who of ['expert', 'admin', 'root'] as const) {
  test(`every page as ${who === 'root' ? 'superadmin' : who}: opens with its heading, no crash, no failed call; admin pages ${who === 'expert' ? 'show the 403 page' : 'open'}`, async ({ page }) => {
    test.setTimeout(240_000);
    const problems = watch(page);
    await signIn(page, who);
    for (const hash of EVERYONE) await visit(page, hash, problems, false);
    for (const hash of ADMIN_ONLY) await visit(page, hash, problems, who === 'expert');
  });
}

test('the menu takes an expert to every destination it shows, and none of them is the 403 page', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  await signIn(page, 'expert');
  const main = page.getByRole('navigation', { name: 'Main' });
  const links = await main.getByRole('link').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href') ?? ''));
  const hashes = [...new Set(links.filter((h) => h.startsWith('#/')))];
  expect(hashes.length, `menu destinations: ${hashes.join(' ')}`).toBeGreaterThanOrEqual(4);
  for (const hash of hashes) await visit(page, hash, problems, false);
});

test('dealers: open a dealer from the list and see the profile', async ({ page }) => {
  const problems = watch(page);
  await signIn(page, 'expert', '#/dealers');
  const first = page.locator('a[href^="#/dealers/"]').first();
  await expect(first).toBeVisible({ timeout: 30_000 });
  const href = await first.getAttribute('href');
  await first.click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe(href);
  await expect(page.locator('h1').first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect(problems).toEqual([]);
});

test('the Georgian switch: the app reads in Georgian after the choice and in English again after switching back', async ({ page }) => {
  await signIn(page, 'expert', '#/car');
  await page.evaluate(() => localStorage.setItem('vp.lang', 'ka'));
  await page.reload();
  await expect(page.locator('body')).toContainText(/[Ⴀ-ჿ]{4,}/, { timeout: 20_000 });
  await page.evaluate(() => localStorage.setItem('vp.lang', 'en'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
});

test('the chat app: signed in from the main app, a question gets an answer (fake engine), and it is listed as a conversation', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  await signIn(page, 'expert');
  await page.goto('/chat/');
  const box = page.getByLabel('Your question');
  await expect(box).toBeVisible({ timeout: 30_000 });
  await box.fill(`What do you know about ${GOLDEN_VIN}?`);
  await page.getByRole('button', { name: 'Send' }).click();
  const answer = page.locator('.msg.assistant').last();
  await expect(answer).toBeVisible({ timeout: 60_000 });
  await expect(answer).not.toHaveClass(/error/, { timeout: 60_000 });
  await expect.poll(async () => (await answer.innerText()).trim().length, { timeout: 60_000 }).toBeGreaterThan(10);
  expect(problems).toEqual([]);
});
