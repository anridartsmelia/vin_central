import { apiUrl } from '../kit/apiBase';
import { HttpError, request } from '../kit/http';
import { clearMemo } from '../kit/memo';
import { isRole } from './roles';
import type { AuthUser } from './roles';

/**
 * The session calls (docs/contracts/identity-assertion.md section 1). The session is an
 * HttpOnly cookie that the server sets and clears; this app never sees, stores or sends a
 * token. All three calls pass `session: false`: a 401 here is an answer ("not signed in",
 * "wrong password"), not a lost session, so it must not trigger the sign-in page by itself.
 */

function asUser(u: unknown): AuthUser {
  const o = u as Partial<AuthUser> | null;
  if (!o || typeof o !== 'object' || typeof o.id !== 'number' || typeof o.email !== 'string' || !isRole(o.role)) {
    throw new Error('The server answered with a user this app does not understand.');
  }
  return { id: o.id, email: o.email, name: typeof o.name === 'string' ? o.name : null, role: o.role };
}

/** What `GET /auth/me` said: the person, or why there is none (`code` is the server's: `auth_required`, `session_expired`, `account_disabled`). */
export type Probe = { user: AuthUser } | { user: null; code: string | null };

/** Who the cookie belongs to, and when nobody, the reason the server gave. Failures other than 401 throw. */
export async function probeMe(signal?: AbortSignal): Promise<Probe> {
  try {
    return { user: asUser(await request<unknown>(apiUrl('/auth/me'), { session: false, signal })) };
  } catch (e) {
    if (e instanceof HttpError && e.kind === 'auth') return { user: null, code: e.code ?? null };
    throw e;
  }
}

/** Who the cookie belongs to, or null when there is no valid session. Other failures throw. */
export async function fetchMe(signal?: AbortSignal): Promise<AuthUser | null> {
  return (await probeMe(signal)).user;
}

/**
 * Sign in. The body still carries `accessToken` for script clients; it is ignored here: the
 * cookie is the session. 401 `invalid_credentials` and 429 `login_throttled` reach the form.
 */
export async function postLogin(email: string, password: string): Promise<AuthUser> {
  const r = await request<{ user: unknown }>(apiUrl('/auth/login'), {
    method: 'POST', body: { email, password }, session: false,
  });
  // integration: answers shared per tab by kit/memo.ts belong to the previous person; a new
  // sign-in must not see them (live model-card blocks can depend on the role).
  clearMemo();
  return asUser(r?.user);
}

/** Sign out (clears the cookie). Needs the CSRF header, which the kit adds. A 401 means already out. */
export async function postLogout(): Promise<void> {
  clearMemo();
  try {
    await request<unknown>(apiUrl('/auth/logout'), { method: 'POST', body: {}, session: false });
  } catch (e) {
    if (e instanceof HttpError && e.kind === 'auth') return;
    throw e;
  }
}
