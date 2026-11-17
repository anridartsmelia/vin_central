import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HttpError, TimeoutError, activeJobWatches, busyWaitS, classify, failKind, getJson, postJson, request, setSessionHandlers,
} from '../src/kit/http';
import type { PendingInfo } from '../src/kit/http';

/**
 * The kit's http against the contract (docs/contracts/error-and-states.md, jobs-202.md): what each
 * answer becomes, which requests are retried and how often, how a 202 is polled, and what is
 * (never) sent. fetch is a script; time is fake, so a 90 s cap costs nothing.
 */

type Step = Response | ((url: string, init: RequestInit) => Response | Promise<Response>);
const calls: { url: string; init: RequestInit }[] = [];

function res(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  const noBody = status === 204 || body === undefined;
  return new Response(noBody ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}
/** fetch answers the steps in order; the last one repeats. A function step sees the call. */
function script(...steps: Step[]) {
  let i = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const s = steps[Math.min(i++, steps.length - 1)];
    return typeof s === 'function' ? s(url, init) : s.clone();
  }));
}
const get = (url = '/api/m/lab/meta', o = {}) => request<unknown>(url, o);
const settle = <T,>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e) => ({ ok: false as const, e: e as unknown }));

beforeEach(() => {
  calls.length = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  setSessionHandlers({});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('classify (a status and a code become a kind)', () => {
  it.each([
    [401, 'auth_required', 'auth'], [401, 'session_expired', 'auth'], [401, 'account_disabled', 'auth'],
    [401, 'invalid_credentials', 'invalid'], [403, 'forbidden_role', 'forbidden'], [403, 'csrf_required', 'forbidden'],
    [404, 'vin_not_found', 'notfound'], [400, undefined, 'invalid'], [422, 'validation_failed', 'invalid'],
    [429, 'rate_limited', 'busy'], [429, 'login_throttled', 'busy'], [503, 'busy', 'busy'],
    [503, 'models_unavailable', 'unavailable'], [503, 'db_unavailable', 'unavailable'], [502, 'upstream_error', 'unavailable'],
    [504, 'upstream_timeout', 'unavailable'], [500, 'internal_error', 'error'], [413, 'payload_too_large', 'error'],
  ])('%i %s -> %s', (status, code, kind) => {
    expect(classify(status, code)).toBe(kind);
  });
});

describe('what every request carries', () => {
  it('sends the cookie, the CSRF header on a POST, and never an Authorization header', async () => {
    script(res(200, { ok: 1 }), res(200, { ok: 2 }));
    await postJson('/api/auth/logout', {}, { session: false });
    await get('/api/auth/me');
    const [post, getc] = calls;
    expect(post.init.method).toBe('POST');
    expect(post.init.credentials).toBe('include');
    const ph = post.init.headers as Record<string, string>;
    expect(ph['X-VC-Csrf']).toBe('1');
    expect(ph['Content-Type']).toBe('application/json');
    expect(Object.keys(ph).map((k) => k.toLowerCase())).not.toContain('authorization');
    const gh = getc.init.headers as Record<string, string>;
    expect(gh['X-VC-Csrf']).toBeUndefined();
    expect(getc.init.credentials).toBe('include');
  });

  it('routes the Lab\'s old names through the gateway and leaves Nest routes alone', async () => {
    script(res(200, {}));
    await getJson('/api/vinprice?vin=X');
    await getJson('/api/models/resale.blend?live=true');
    await getJson('/api/auth/me');
    expect(calls.map((c) => c.url)).toEqual(['/api/m/lab/vinprice?vin=X', '/api/m/models/resale.blend?live=true', '/api/auth/me']);
  });
});

describe('401, 403 and the session', () => {
  it('a 401 tells the session handler and throws kind auth', async () => {
    const onUnauthorized = vi.fn();
    setSessionHandlers({ onUnauthorized });
    script(res(401, { statusCode: 401, error: 'Unauthorized', message: 'Your session has expired.', code: 'session_expired', rid: 'r1' }));
    const r = await settle(get());
    expect(r.ok).toBe(false);
    const e = (r as { e: HttpError }).e;
    expect(e).toBeInstanceOf(HttpError);
    expect(e.kind).toBe('auth');
    expect(e.code).toBe('session_expired');
    expect(e.rid).toBe('r1');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('a 401 on the login form (session:false) is the form\'s, not the session handler\'s', async () => {
    const onUnauthorized = vi.fn();
    setSessionHandlers({ onUnauthorized });
    script(res(401, { statusCode: 401, message: 'Wrong email or password.', code: 'invalid_credentials', rid: 'r2' }));
    const r = await settle(postJson('/api/auth/login', { email: 'a@b.c', password: 'x' }, { session: false }));
    expect((r as { e: HttpError }).e.kind).toBe('invalid');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('a 401 with a plain Nest body (no code yet) is still the auth state', async () => {
    const onUnauthorized = vi.fn();
    setSessionHandlers({ onUnauthorized });
    script(res(401, { statusCode: 401, message: 'Unauthorized' }));
    const r = await settle(get());
    expect((r as { e: HttpError }).e.kind).toBe('auth');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('403 csrf_required reloads the session once and repeats the request once', async () => {
    const refreshSession = vi.fn(async () => {});
    setSessionHandlers({ refreshSession });
    script(res(403, { statusCode: 403, message: 'x', code: 'csrf_required', rid: 'r3' }), res(200, { saved: true }));
    const r = await settle(postJson('/api/settings/x', { a: 1 }));
    expect(r).toEqual({ ok: true, v: { saved: true } });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });

  it('a second csrf_required is an error, not a loop', async () => {
    const refreshSession = vi.fn(async () => {});
    setSessionHandlers({ refreshSession });
    script(res(403, { statusCode: 403, message: 'x', code: 'csrf_required', rid: 'r4' }));
    const r = await settle(postJson('/api/settings/x', {}));
    expect((r as { e: HttpError }).e.kind).toBe('forbidden');
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });

  it('403 forbidden_role is the forbidden state: no retry, no session reload', async () => {
    const refreshSession = vi.fn(async () => {});
    const onUnauthorized = vi.fn();
    setSessionHandlers({ refreshSession, onUnauthorized });
    script(res(403, { statusCode: 403, message: 'Requires role: superadmin or admin. You are expert.', code: 'forbidden_role', rid: 'r5' }));
    const r = await settle(get('/api/m/ops/monitor'));
    expect((r as { e: HttpError }).e.kind).toBe('forbidden');
    expect(calls).toHaveLength(1);
    expect(refreshSession).not.toHaveBeenCalled();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});

describe('busy and unavailable', () => {
  const busy = () => res(503, { statusCode: 503, error: 'Service Unavailable', message: 'busy', code: 'busy', rid: 'b', retry_after_s: 2 }, { 'Retry-After': '2' });

  it('a GET waits the server\'s number and tries again', async () => {
    script(busy(), res(200, { fine: true }));
    const onBusy = vi.fn();
    const p = settle(get('/api/m/lab/meta', { onBusy }));
    await vi.advanceTimersByTimeAsync(1999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(await p).toEqual({ ok: true, v: { fine: true } });
    expect(calls).toHaveLength(2);
    expect(onBusy).toHaveBeenCalledWith({ waitS: 2, attempt: 1 });
  });

  it('gives up after three retries with kind busy (four calls)', async () => {
    script(busy());
    const p = settle(get());
    await vi.advanceTimersByTimeAsync(10_000);
    const r = await p;
    expect((r as { e: HttpError }).e.kind).toBe('busy');
    expect(calls).toHaveLength(4);
  });

  it('never retries a POST', async () => {
    script(busy());
    const r = await settle(postJson('/api/m/ops/jobs', { kind: 'x' }));
    expect((r as { e: HttpError }).e.kind).toBe('busy');
    expect(calls).toHaveLength(1);
  });

  it('429 rate_limited without a number waits 2 s; the wait is clamped to 1..60 s', () => {
    expect(busyWaitS(new HttpError(429, 'x', undefined, { code: 'rate_limited' }))).toBe(2);
    expect(busyWaitS(new HttpError(429, 'x', undefined, { code: 'rate_limited', retryAfterS: 0.2 }))).toBe(1);
    expect(busyWaitS(new HttpError(429, 'x', undefined, { code: 'rate_limited', retryAfterS: 900 }))).toBe(60);
  });

  it('models_unavailable: one retry of a GET after 2 s, then the unavailable state', async () => {
    script(res(503, { statusCode: 503, message: 'down', code: 'models_unavailable', rid: 'u' }));
    const p = settle(get());
    await vi.advanceTimersByTimeAsync(2100);
    const r = await p;
    expect((r as { e: HttpError }).e.kind).toBe('unavailable');
    expect(calls).toHaveLength(2);
  });

  it('a request that does not answer in time is a TimeoutError', async () => {
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => {
      init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    })));
    const p = settle(get('/api/m/lab/meta', { timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(1001);
    const r = await p;
    expect((r as { e: unknown }).e).toBeInstanceOf(TimeoutError);
  });
});

const ACCEPTED = {
  status: 'pending', rid: 'a1', job_id: 'j7', status_url: '/api/jobs/j7', kind: 'price.estimate', queue: 'estimate',
  eta_s: 7, queue_position: 2, poll_after_ms: 1500, retry_after_s: 2, result_url: '/api/m/lab/vinprice?vin=V',
};
const job = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 'j7', kind: 'price.estimate', queue: 'estimate', status, attempts: 1, max_attempts: 3, created_at: '2026-10-20T10:00:00Z',
  finished_at: status === 'succeeded' ? '2026-10-20T10:00:09Z' : null, eta_s: 3, queue_position: 0, rid: 'a2', ...extra,
});

describe('a 202 (jobs-202.md)', () => {
  it('polls the job on Nest, then repeats the original request, which answers 200', async () => {
    script(
      res(202, ACCEPTED),
      res(200, job('running', { progress: { fraction: 0.4 } })),
      res(200, job('succeeded', { result_url: '/api/m/lab/vinprice?vin=V' })),
      res(200, { price: 6762 }),
    );
    const seen: PendingInfo[] = [];
    const p = settle(request('/api/m/lab/vinprice?vin=V', { onPending: (i) => seen.push(i) }));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen[0]).toMatchObject({ status: 'pending', jobId: 'j7', etaS: 7, queuePosition: 2, fraction: null, stillWorking: false });
    await vi.advanceTimersByTimeAsync(1500);               // first poll after poll_after_ms
    expect(calls.map((c) => c.url)).toEqual(['/api/m/lab/vinprice?vin=V', '/api/jobs/j7']);
    expect(seen.at(-1)?.fraction).toBe(0.4);
    await vi.advanceTimersByTimeAsync(2250);               // then 1.5x longer
    expect(await p).toEqual({ ok: true, v: { price: 6762 } });
    expect(calls.map((c) => c.url)).toEqual(['/api/m/lab/vinprice?vin=V', '/api/jobs/j7', '/api/jobs/j7', '/api/m/lab/vinprice?vin=V']);
  });

  it('the poll interval grows 1.5 s, 2.25 s, 3.4 s and stops at 5 s', async () => {
    const stamps: number[] = [];
    script(res(202, ACCEPTED), (url) => {
      if (url === '/api/jobs/j7') stamps.push(Date.now());
      return res(200, job('running'));
    });
    const t0 = Date.now();
    const p = settle(request('/api/m/lab/vinprice?vin=V'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(stamps.length).toBeGreaterThanOrEqual(5);
    const gaps = [stamps[0] - t0, ...stamps.slice(1).map((s, i) => s - stamps[i])];
    const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThanOrEqual(50);
    near(gaps[0], 1500);   // poll_after_ms
    near(gaps[1], 2250);   // x 1.5
    near(gaps[2], 3375);   // x 1.5
    near(gaps[3], 5000);   // capped at 5 s
    near(gaps[4], 5000);
    await vi.advanceTimersByTimeAsync(80_000);
    await p;
  });

  it('shows "still working" after 90 s of polling, and the job is left running', async () => {
    script(res(202, ACCEPTED), res(200, job('running')));
    const seen: PendingInfo[] = [];
    const p = settle(request('/api/m/lab/vinprice?vin=V', { onPending: (i) => seen.push(i) }));
    await vi.advanceTimersByTimeAsync(95_000);
    const r = await p;
    const e = (r as { e: HttpError }).e;
    expect(e.kind).toBe('pending');
    expect(e.code).toBe('still_working');
    expect(seen.at(-1)?.stillWorking).toBe(true);
    expect(activeJobWatches()).toBe(0);
  });

  it('one poll loop per job id, however many components ask', async () => {
    script(res(202, ACCEPTED), res(202, ACCEPTED), res(200, job('succeeded')), res(200, { price: 1 }));
    const a = settle(request('/api/m/lab/vinprice?vin=V'));
    const b = settle(request('/api/m/lab/vinprice?vin=V'));
    await vi.advanceTimersByTimeAsync(0);
    expect(activeJobWatches()).toBe(1);
    await vi.advanceTimersByTimeAsync(1600);
    expect(calls.filter((c) => c.url === '/api/jobs/j7')).toHaveLength(1);
    expect((await a).ok).toBe(true);
    expect((await b).ok).toBe(true);
    expect(activeJobWatches()).toBe(0);
  });

  it('a failed job is an error carrying the job\'s own code; a cancelled one too', async () => {
    script(res(202, ACCEPTED), res(200, job('failed', { error: { code: 'fit_failed', message: 'no fit for toyota camry', retryable: false } })));
    const p = settle(request('/api/m/lab/vinprice?vin=V'));
    await vi.advanceTimersByTimeAsync(1600);
    const e = ((await p) as { e: HttpError }).e;
    expect(e.kind).toBe('error');
    expect(e.code).toBe('fit_failed');
    expect(e.job?.status).toBe('failed');
  });

  it('warming is polled at its own delay and never answered as a verdict', async () => {
    const warming = { status: 'warming', rid: 'w', reason_code: 'fits_loading', poll_after_ms: 600, retry_after_s: 1, result_url: '/api/m/lab/vinprice?vin=V' };
    script(res(202, warming), res(202, warming), res(200, { price: 6762 }));
    const seen: PendingInfo[] = [];
    const p = settle(request('/api/m/lab/vinprice?vin=V', { onPending: (i) => seen.push(i) }));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen[0]).toMatchObject({ status: 'warming', reason: 'fits_loading', jobId: null });
    await vi.advanceTimersByTimeAsync(1300);
    expect(await p).toEqual({ ok: true, v: { price: 6762 } });
    expect(calls).toHaveLength(3);
    expect(seen.every((s) => s.status === 'warming')).toBe(true);
  });

  it('a 401 while polling is the auth state like any other request', async () => {
    const onUnauthorized = vi.fn();
    setSessionHandlers({ onUnauthorized });
    script(res(202, ACCEPTED), res(401, { statusCode: 401, message: 'x', code: 'session_expired', rid: 'p' }));
    const p = settle(request('/api/m/lab/vinprice?vin=V'));
    await vi.advanceTimersByTimeAsync(1600);
    expect(((await p) as { e: HttpError }).e.kind).toBe('auth');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('a POST that answers 202 hands the accepted body back (an ops job), without polling', async () => {
    script(res(202, { ...ACCEPTED, kind: 'ops.backtest', queue: 'batch' }));
    const r = await postJson<{ status: string; job_id: string }>('/api/m/ops/jobs', { kind: 'ops.backtest' });
    expect(r).toMatchObject({ status: 'pending', job_id: 'j7' });
    expect(calls).toHaveLength(1);
  });

  it('a caller\'s abort stops the wait', async () => {
    script(res(202, ACCEPTED), res(200, job('running')));
    const ctl = new AbortController();
    const p = settle(request('/api/m/lab/vinprice?vin=V', { signal: ctl.signal }));
    await vi.advanceTimersByTimeAsync(1600);
    ctl.abort();
    await vi.advanceTimersByTimeAsync(10);
    const r = await p;
    expect(r.ok).toBe(false);
    expect(((r as { e: Error }).e).name).toBe('AbortError');
    expect(activeJobWatches()).toBe(0);
  });
});

describe('failKind (what a screen that kept only the text still knows)', () => {
  it.each([
    ['HttpError: 503 busy: The system is busy.', 'busy'],
    ['HttpError: 503 models_unavailable: down', 'unavailable'],
    ['HttpError: 403 forbidden_role: nope', 'forbidden'],
    ['HttpError: 404 vin_not_found: nope', 'notfound'],
    ['HttpError: 401 session_expired: x', 'auth'],
    ['HttpError: 500 internal_error: x', 'http'],
    ['Error: 404 /api/old', 'notfound'],
    ['TimeoutError: timeout after 15 s: /api/x', 'timeout'],
    ['TypeError: Failed to fetch', 'unreachable'],
    ['something else', 'other'],
  ])('%s -> %s', (text, kind) => {
    expect(failKind(text)).toBe(kind);
  });

  it('reads the kind off the error object itself', () => {
    expect(failKind(new HttpError(503, '/x', undefined, { code: 'busy' }))).toBe('busy');
    expect(failKind(new HttpError(422, '/x', undefined, { code: 'validation_failed' }))).toBe('http');
    expect(failKind(new TimeoutError('/x', 1000))).toBe('timeout');
  });
});
