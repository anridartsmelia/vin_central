import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { USERS } from './users.mjs';

export type Who = 'expert' | 'admin' | 'root';
const EMAIL: Record<Who, string> = { expert: 'expert@stub.test', admin: 'admin@stub.test', root: 'root@stub.test' };

export interface LogEntry {
  t: number; method: string; path: string; query: string; cookie: boolean; csrf: string | null; authorization: boolean; status: number;
}

export const reset = (request: APIRequestContext) => request.post('/__stub/reset');
export const setMode = (request: APIRequestContext, mode: Record<string, unknown>) => request.post('/__stub/mode', { data: mode });
export async function log(request: APIRequestContext): Promise<LogEntry[]> {
  return (await request.get('/__stub/log')).json();
}

/** Fill the sign-in form and submit. */
export async function signIn(page: Page, who: Who, password?: string) {
  const u = USERS.find((x) => x.email === EMAIL[who])!;
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password').fill(password ?? u.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Sign in from the start page and wait for the app. */
export async function startSignedIn(page: Page, who: Who, hash = '#/car') {
  await page.goto('/' + hash);
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await signIn(page, who);
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
}

export const hashOf = (page: Page) => new URL(page.url()).hash;

/** A screenshot for the human review (copied to the laptop by tools/ci/P2.9.sh). */
export async function shot(page: Page, name: string) {
  mkdirSync('test-results/shots', { recursive: true });
  await page.screenshot({ path: `test-results/shots/${name}.png` });
}
