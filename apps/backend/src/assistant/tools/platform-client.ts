/**
 * How an assistant tool reads the platform: over HTTP, through the platform's own API, AS THE SIGNED-IN USER.
 *
 * The request carries the user's own session token as a Bearer token, so it passes the same global guards as the browser does
 * (JWT, role check, rate limit, gateway policy, the audit interceptor that records every VIN and dealer read under the user's
 * name). The assistant therefore has no access of its own: what a role may not open in the app, its tools cannot read either.
 *
 * GET, plus POST to the few report routes in POST_ALLOWED; only paths under /api, only to a loopback address of this
 * same server (ASSISTANT_SELF_URL is refused otherwise, so a misconfiguration can never send a user's token to another host).
 */

export interface PlatformResponse {
  status: number;
  /** Parsed JSON, or null. */
  body: unknown;
  /** The route answered 202 and the job did not finish within the wait. */
  pending?: boolean;
  ms: number;
}

export interface PlatformClient {
  get(path: string, query?: Record<string, string | number | boolean | undefined | null>): Promise<PlatformResponse>;
  /**
   * A POST, only to the paths in POST_ALLOWED (starting a VIN report, its cost estimate, cancelling it). A report that
   * pays a source is never posted by a tool: the tool proposes it and the person's confirm click posts it (actions.ts).
   */
  post?(path: string, body: Record<string, unknown>): Promise<PlatformResponse>;
}

/** The only routes an assistant tool may POST to, as the signed-in user. */
export const POST_ALLOWED: readonly RegExp[] = [/^\/reports$/, /^\/reports\/estimate$/, /^\/reports\/[0-9a-f-]{36}\/cancel$/];
export const postAllowed = (path: string): boolean => POST_ALLOWED.some((re) => re.test(path));

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The base URL the tools call, checked: http, loopback host, explicit port, nothing else. */
export function checkSelfUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('ASSISTANT_SELF_URL is not a URL');
  }
  if (u.protocol !== 'http:') throw new Error('ASSISTANT_SELF_URL must be http on a loopback address');
  if (!LOOPBACK.has(u.hostname)) throw new Error('ASSISTANT_SELF_URL must name a loopback address of this server');
  if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) throw new Error('ASSISTANT_SELF_URL must be scheme, host and port only');
  return `${u.protocol}//${u.host}`;
}

/** A path a tool may ask for: starts with /, plain URL characters, no dot segments, no query (that goes in `query`). */
export function safePath(path: string): boolean {
  return /^\/[A-Za-z0-9/_\-.%~]*$/.test(path) && !/(^|\/)\.\.?(\/|$)/.test(path) && !path.includes('//');
}

export function buildQuery(q?: Record<string, string | number | boolean | undefined | null>): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const k of Object.keys(q).sort()) {
    const v = q[k];
    if (v === undefined || v === null || v === '') continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
  headers: { get(name: string): string | null };
}>;

export interface LoopbackOptions {
  base: string;
  /** The signed-in user's own session token. */
  token: string;
  /** The request id of the chat request (carried for the logs). */
  rid: string;
  timeoutMs: number;
  /** How long a 202 job is polled before the tool reports "still being computed". */
  pendingWaitMs?: number;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
}

export class LoopbackPlatformClient implements PlatformClient {
  private readonly base: string;
  private readonly fetchImpl: FetchLike;

  constructor(private readonly o: LoopbackOptions) {
    this.base = checkSelfUrl(o.base);
    this.fetchImpl = o.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  async get(path: string, query?: Record<string, string | number | boolean | undefined | null>): Promise<PlatformResponse> {
    if (!safePath(path)) throw new Error(`refused path ${path.slice(0, 80)}`);
    const t0 = Date.now();
    const first = await this.raw(`/api${path}${buildQuery(query)}`);
    if (first.status !== 202) return { ...first, ms: Date.now() - t0 };
    // A per-car route that is still computing (docs/contracts/jobs-202.md): poll the job on Nest, then repeat the request once.
    const body = (first.body ?? {}) as { status_url?: unknown; poll_after_ms?: unknown };
    const statusUrl = typeof body.status_url === 'string' && /^\/api\/jobs\/[A-Za-z0-9_-]{1,40}$/.test(body.status_url) ? body.status_url : null;
    const deadline = t0 + (this.o.pendingWaitMs ?? 25_000);
    let wait = typeof body.poll_after_ms === 'number' ? Math.min(Math.max(body.poll_after_ms, 500), 5000) : 1500;
    while (Date.now() + wait < deadline) {
      await sleep(wait, this.o.signal);
      wait = Math.min(wait * 1.5, 5000);
      if (statusUrl) {
        const st = await this.raw(statusUrl);
        const s = String(((st.body ?? {}) as { status?: unknown }).status ?? '');
        if (['failed', 'cancelled', 'dead'].includes(s)) return { status: 502, body: { error: 'job_failed' }, ms: Date.now() - t0 };
        if (!['succeeded', 'done', 'completed'].includes(s)) continue;
      }
      const again = await this.raw(`/api${path}${buildQuery(query)}`);
      if (again.status !== 202) return { ...again, ms: Date.now() - t0 };
    }
    return { status: 202, body: null, pending: true, ms: Date.now() - t0 };
  }

  async post(path: string, body: Record<string, unknown>): Promise<PlatformResponse> {
    if (!safePath(path) || !postAllowed(path)) throw new Error(`refused POST ${path.slice(0, 80)}`);
    const t0 = Date.now();
    const r = await this.raw(`/api${path}`, body);
    return { ...r, ms: Date.now() - t0 };
  }

  private async raw(pathAndQuery: string, postBody?: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
    const onAbort = () => ctrl.abort();
    this.o.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const headers: Record<string, string> = { authorization: `Bearer ${this.o.token}`, accept: 'application/json', 'x-vc-assistant': '1' };
      if (postBody) {
        headers['content-type'] = 'application/json';
        headers['x-vc-csrf'] = '1';
      }
      const r = await this.fetchImpl(this.base + pathAndQuery, {
        method: postBody ? 'POST' : 'GET',
        headers,
        ...(postBody ? { body: JSON.stringify(postBody) } : {}),
        signal: ctrl.signal,
      });
      const text = await r.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      return { status: r.status, body };
    } finally {
      clearTimeout(timer);
      this.o.signal?.removeEventListener('abort', onAbort);
    }
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    }, { once: true });
  });
}
