import type { CheckView, HistoryItem, Me, WrongItem } from './types';

/**
 * Calls to the platform API through this app's own server (same origin), so the session cookie, the CSRF header
 * (X-VC-Csrf on every state-changing request) and the roles are the platform's own.
 *
 * Errors carry the status and the platform's error code; the pages show their own Georgian sentence for them
 * (ka.ts errorText), never the server's English message.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = (...a) => fetch(...a);
/** Tests swap the network. */
export function setFetch(f: FetchLike): void {
  fetchImpl = f;
}

let onSessionLost: (() => void) | null = null;
/** The app's handler for a session that ended while it was in use. */
export function setSessionLost(f: (() => void) | null): void {
  onSessionLost = f;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, o: { session?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-VC-Csrf'] = '1';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetchImpl(`/api${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network', 'network');
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok) {
    const b = (json ?? {}) as { code?: unknown; message?: unknown };
    const code = typeof b.code === 'string' ? b.code : res.status === 401 ? 'auth_required' : 'error';
    const err = new ApiError(res.status, code, typeof b.message === 'string' ? b.message : `HTTP ${res.status}`);
    if (res.status === 401 && o.session !== false) onSessionLost?.();
    throw err;
  }
  return json as T;
}

export const api = {
  me: () => call<Me>('GET', '/auth/me', undefined, { session: false }),
  login: (email: string, password: string) =>
    call<{ user: Me }>('POST', '/auth/login', { email, password }, { session: false }),
  logout: () => call<unknown>('POST', '/auth/logout', undefined, { session: false }),
  start: (vin: string) => call<CheckView>('POST', '/expertise/checks', { vin }),
  check: (id: number) => call<CheckView>('GET', `/expertise/checks/${id}`),
  /** Check the car again: asks the sources that failed or did not have it; the AI answers again only on new data. */
  recheck: (id: number) => call<CheckView>('POST', `/expertise/checks/${id}/recheck`),
  history: (limit = 100) => call<HistoryItem[]>('GET', `/expertise/checks?limit=${limit}`),
  feedback: (id: number, wrong: WrongItem[]) =>
    call<CheckView>('POST', `/expertise/checks/${id}/feedback`, {
      wrong: wrong.map((w) => (w.comment ? { key: w.key, comment: w.comment } : { key: w.key })),
    }),
};
