/**
 * The kit's fetch. One place decides how a request is made and what an answer means,
 * so no screen reads a raw status number. The contract is docs/contracts/error-and-states.md
 * (kinds, retries, polling) and docs/contracts/jobs-202.md (the 202 body, the job status).
 *
 * Every request:
 *  - carries the session cookie (`credentials: 'include'`); the page never reads a token;
 *  - carries `X-VC-Csrf: 1` when it is not a GET, HEAD or OPTIONS (cookie auth needs it);
 *  - is aborted by its caller's signal or after `timeoutMs` (15 s unless told otherwise);
 *  - is named by one of the helpers in ./apiBase (old Lab URLs are routed through the gateway).
 *
 * Every answer becomes either a value or an HttpError whose `kind` is one of
 *   auth        401: the session is gone. The app shows the sign-in page and returns to the
 *               same hash route afterwards (setSessionHandlers.onUnauthorized).
 *   forbidden   403 forbidden_role. (403 csrf_required is handled here: the session is
 *               reloaded once and the request repeated once; a second one is an error.)
 *   busy        429 and 503 busy: wait the server's number (1 to 60 s), a GET is retried up
 *               to 3 times, a POST never. 429 rate_limited: one retry, and none when the wait is over 15 s.
 *   unavailable 502, 503 models_unavailable / db_unavailable, 504: one retry of a GET after 2 s.
 *   notfound    404.   invalid  400 and 422.   error  500 and anything else.
 *   pending / warming   a 202 (see below). Only thrown when polling gave up (`stillWorking`).
 *
 * 202: a compute route that cannot answer inside its wait budget answers 202 with
 * `{status: 'pending' | 'warming', job_id, status_url, result_url, poll_after_ms, ...}`.
 * `request` (GET) follows it: it reports progress through `onPending`, polls the job on
 * Nest (1.5 s growing by 1.5x to 5 s, paused while the tab is hidden, 90 s of visible time at
 * most), and when the job has succeeded repeats the original request, which then answers 200
 * from the cache. A `warming` answer is polled at its `retry_after_s` and is never rendered
 * as a verdict. One poll loop runs per job id however many components ask.
 *
 * A published presentation copy has no API: the data is baked into `window.__DEMO_DATA__`
 * (backend/scripts/export_static.py). `baked()` exposes it; each caller decides what a
 * baked answer looks like.
 */
import { apiUrl, serverUrl, toGatewayUrl } from './apiBase';

export const TIMEOUT_MS = 15_000;
/** How long a job is polled (visible time) before the page says "Still working". */
export const POLL_CAP_MS = 90_000;
const POLL_FIRST_MS = 1_500;
const POLL_MAX_MS = 5_000;
const POLL_GROWTH = 1.5;

export type ErrorKind =
  | 'auth' | 'forbidden' | 'busy' | 'unavailable' | 'notfound' | 'invalid' | 'error'
  | 'pending' | 'warming';

/** What kind of failure an error is, so the screen can say it in words. */
export type FailKind = 'timeout' | 'unreachable' | 'http' | 'other' | Exclude<ErrorKind, 'error' | 'invalid'>;

/** The one error body of every non-2xx answer under /api (contracts/schemas/error.schema.json). */
export interface ErrorBody {
  statusCode?: number; error?: string; message?: string | string[]; code?: string; rid?: string;
  retry_after_s?: number; params?: Record<string, unknown>;
  details?: { field: string; issue: string; message?: string }[];
}

export interface HttpErrorMeta {
  kind?: ErrorKind; code?: string; rid?: string; retryAfterS?: number;
  params?: Record<string, unknown>; details?: ErrorBody['details']; english?: string;
  /** A job that failed or polling that gave up: the job it was about. */
  job?: JobStatus | null;
}

export class HttpError extends Error {
  readonly kind: ErrorKind;
  readonly code?: string;
  readonly rid?: string;
  readonly retryAfterS?: number;
  readonly params?: Record<string, unknown>;
  readonly details?: ErrorBody['details'];
  /** The server's English sentence (a fallback: the page writes the reader's language from `code`). */
  readonly english?: string;
  readonly job?: JobStatus | null;
  constructor(public status: number, public path: string, message?: string, meta: HttpErrorMeta = {}) {
    super(message ?? `${status} ${path}`);
    this.name = 'HttpError';
    this.kind = meta.kind ?? classify(status, meta.code);
    this.code = meta.code; this.rid = meta.rid; this.retryAfterS = meta.retryAfterS;
    this.params = meta.params; this.details = meta.details; this.english = meta.english;
    this.job = meta.job;
  }
}
export class TimeoutError extends Error {
  constructor(public path: string, public ms: number) {
    super(`timeout after ${Math.round(ms / 1000)} s: ${path}`);
    this.name = 'TimeoutError';
  }
}

/** The kind an answer has, from its status and (when the server sent one) its `code`. */
export function classify(status: number, code?: string): ErrorKind {
  if (status === 401) return code === 'invalid_credentials' ? 'invalid' : 'auth';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'notfound';
  if (status === 429) return 'busy';
  if (status === 503) return code === 'busy' ? 'busy' : 'unavailable';
  if (status === 502 || status === 504) return 'unavailable';
  if (status === 413) return 'error';
  if (status === 400 || status === 422) return 'invalid';
  return 'error';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function baked(): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return typeof window !== 'undefined' ? (window as any).__DEMO_DATA__ : undefined;
}

// ---- session hooks (set by the auth module; http.ts must not import it) ------------------------------

export interface SessionHandlers {
  /** A 401 arrived (not from the login form): drop the user and show the sign-in page. */
  onUnauthorized?: (e: HttpError) => void;
  /** A 403 csrf_required arrived: reload the session (GET /auth/me) once. */
  refreshSession?: () => Promise<void>;
}
let handlers: SessionHandlers = {};
export function setSessionHandlers(h: SessionHandlers): void { handlers = h; }

// ---- the visible clock: polling time that does not count while the tab is hidden --------------------------

let hiddenTotal = 0;
let hiddenSince: number | null = null;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
if (typeof document !== 'undefined') {
  if (isHidden()) hiddenSince = now();
  document.addEventListener('visibilitychange', () => {
    if (isHidden()) { if (hiddenSince === null) hiddenSince = now(); }
    else if (hiddenSince !== null) { hiddenTotal += now() - hiddenSince; hiddenSince = null; }
  });
}
/** Milliseconds this page has been visible, cumulative. */
export function visibleNow(): number {
  return now() - hiddenTotal - (hiddenSince !== null ? now() - hiddenSince : 0);
}

function abortError(): Error {
  return typeof DOMException !== 'undefined' ? new DOMException('aborted', 'AbortError') : Object.assign(new Error('aborted'), { name: 'AbortError' });
}

/** Sleep `ms`, rejecting at once when `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(abortError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Sleep `ms` of VISIBLE time: while the tab is hidden the clock stops; resumes on return. */
async function sleepVisible(ms: number, signal?: AbortSignal): Promise<void> {
  const end = visibleNow() + ms;
  for (;;) {
    if (signal?.aborted) throw abortError();
    if (isHidden()) {
      await new Promise<void>((resolve, reject) => {
        const on = () => { if (!isHidden()) { cleanup(); resolve(); } };
        const off = () => { cleanup(); reject(abortError()); };
        const cleanup = () => { document.removeEventListener('visibilitychange', on); signal?.removeEventListener('abort', off); };
        document.addEventListener('visibilitychange', on);
        signal?.addEventListener('abort', off, { once: true });
      });
      continue;
    }
    const left = end - visibleNow();
    if (left <= 0) return;
    await sleep(Math.min(left, 500), signal);
  }
}

// ---- one fetch ------------------------------------------------------------------------------------------

export interface RequestOptions {
  method?: string;
  /** Serialised as JSON. */
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** false: a 401 belongs to the caller (the login form), not to the session handler. */
  session?: boolean;
  /** Follow a 202 (poll, then repeat the request). Default: true for GET and HEAD. */
  follow?: boolean;
  /** Called on every 202 and every poll while a job is not done. */
  onPending?: (p: PendingInfo) => void;
  /** Called before waiting out a busy answer. */
  onBusy?: (b: { waitS: number; attempt: number }) => void;
}

export interface RawAnswer {
  status: number; ok: boolean; body: unknown; rid: string | null; retryAfterS: number | null; location: string | null;
}

const SAFE = /^(GET|HEAD|OPTIONS)$/i;

async function rawFetch(url: string, o: RequestOptions): Promise<RawAnswer> {
  const method = (o.method ?? 'GET').toUpperCase();
  const ms = o.timeoutMs ?? TIMEOUT_MS;
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  o.signal?.addEventListener('abort', onAbort);
  if (o.signal?.aborted) ctl.abort();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, ms);
  try {
    const headers: Record<string, string> = { Accept: 'application/json', ...(o.headers ?? {}) };
    if (!SAFE.test(method)) headers['X-VC-Csrf'] = '1';
    let body: BodyInit | undefined;
    if (o.body !== undefined) { body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    const r = await fetch(url, { method, headers, body, credentials: 'include', signal: ctl.signal });
    let parsed: unknown = null;
    const text = r.status === 204 ? '' : await r.text();
    if (text) { try { parsed = JSON.parse(text); } catch { parsed = null; } }
    const ra = Number(r.headers.get('Retry-After'));
    return {
      status: r.status, ok: r.ok, body: parsed,
      rid: r.headers.get('X-Request-Id'),
      retryAfterS: Number.isFinite(ra) && ra > 0 ? ra : null,
      location: r.headers.get('Location'),
    };
  } catch (e) {
    if (timedOut) throw new TimeoutError(url, ms);
    throw e;
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }
}

function sentence(m: ErrorBody['message']): string | undefined {
  if (Array.isArray(m)) return m.join(', ');
  return typeof m === 'string' ? m : undefined;
}

/** Turn a non-2xx answer into an HttpError (the old Lab bodies `{detail}` and Nest's plain `{message}` too). */
export function toHttpError(url: string, a: RawAnswer): HttpError {
  const b = (a.body && typeof a.body === 'object' ? a.body : {}) as ErrorBody & { detail?: unknown };
  const english = sentence(b.message) ?? (typeof b.detail === 'string' ? b.detail : undefined);
  const code = typeof b.code === 'string' ? b.code : undefined;
  const retry = typeof b.retry_after_s === 'number' ? b.retry_after_s : a.retryAfterS ?? undefined;
  // "503 busy: The system is busy." The leading "<status> <code>" is what failKind reads back
  // when a screen only kept the error as text (useApi stores String(error)).
  const text = `${a.status}${code ? ' ' + code : ''}${english ? ': ' + english : ''}`;
  return new HttpError(a.status, url, text, {
    code, rid: b.rid ?? a.rid ?? undefined, retryAfterS: retry, params: b.params, details: b.details, english,
  });
}

/** An error for a non-2xx answer; a 401 also tells the session handler (unless `session: false`). */
function failFor(url: string, a: RawAnswer, session: boolean | undefined): HttpError {
  const err = toHttpError(url, a);
  if (err.kind === 'auth' && session !== false) handlers.onUnauthorized?.(err);
  return err;
}

// ---- jobs ------------------------------------------------------------------------------------------------

export interface JobStatus {
  id: string; kind: string; queue?: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  dead_letter?: boolean; skipped?: boolean; attempts: number; max_attempts?: number;
  created_at: string; started_at?: string | null; finished_at?: string | null;
  eta_s?: number | null; queue_position?: number | null;
  progress?: { fraction?: number | null; step?: string } | null;
  result_url?: string | null;
  error?: { code: string; message: string; retryable?: boolean } | null;
  requested_by?: string | null; rid: string;
}

export interface JobAccepted {
  status: 'pending' | 'warming'; rid?: string; job_id?: string; status_url?: string; kind?: string; queue?: string;
  eta_s?: number | null; queue_position?: number | null; poll_after_ms?: number; retry_after_s?: number;
  reason_code?: string; result_url?: string; snapshot_set_id?: number | null;
}

/** What the page shows while a result is being prepared (JobPending). */
export interface PendingInfo {
  status: 'pending' | 'warming';
  jobId: string | null; kind: string | null; reason: string | null;
  etaS: number | null; queuePosition: number | null; fraction: number | null;
  /** Visible seconds spent waiting so far. */
  elapsedS: number;
  /** Polling reached its cap: the job goes on, the page stops asking. */
  stillWorking: boolean;
}

function pendingFrom(a: JobAccepted, job: JobStatus | null, startedAt: number, stillWorking = false): PendingInfo {
  return {
    status: a.status,
    jobId: job?.id ?? a.job_id ?? null,
    kind: job?.kind ?? a.kind ?? null,
    reason: a.reason_code ?? null,
    etaS: job?.eta_s ?? a.eta_s ?? null,
    queuePosition: job?.queue_position ?? a.queue_position ?? null,
    fraction: job?.progress?.fraction ?? null,
    elapsedS: Math.round((visibleNow() - startedAt) / 1000),
    stillWorking,
  };
}

function isJobAccepted(b: unknown): b is JobAccepted {
  return !!b && typeof b === 'object' && ((b as JobAccepted).status === 'pending' || (b as JobAccepted).status === 'warming');
}

/** One poll loop per job id: every component waiting for the same job shares it. */
interface Watch { listeners: Set<(j: JobStatus) => void>; done: Promise<JobStatus>; stop: AbortController }
const watches = new Map<string, Watch>();

function watchJob(jobId: string, statusUrl: string, firstDelayMs: number, onUpdate: (j: JobStatus) => void,
                  signal: AbortSignal | undefined): { terminal: Promise<JobStatus>; leave: () => void } {
  let w = watches.get(jobId);
  if (!w) {
    const stop = new AbortController();
    const listeners = new Set<(j: JobStatus) => void>();
    const done = (async () => {
      let interval = firstDelayMs;
      try {
        for (;;) {
          await sleepVisible(interval, stop.signal);
          const a = await rawFetch(statusUrl, { signal: stop.signal });
          if (!a.ok) throw failFor(statusUrl, a, true);
          const j = a.body as JobStatus;
          listeners.forEach((f) => f(j));
          if (j.status === 'succeeded' || j.status === 'failed' || j.status === 'cancelled') return j;
          interval = Math.min(POLL_MAX_MS, Math.round(interval * POLL_GROWTH));
        }
      } finally { watches.delete(jobId); }
    })();
    done.catch(() => { /* every subscriber sees it through `terminal` */ });
    w = { listeners, done, stop };
    watches.set(jobId, w);
  }
  w.listeners.add(onUpdate);
  const mine = w;
  const leave = () => {
    mine.listeners.delete(onUpdate);
    if (mine.listeners.size === 0) mine.stop.abort();
  };
  const terminal = new Promise<JobStatus>((resolve, reject) => {
    if (signal?.aborted) { leave(); reject(abortError()); return; }
    const off = () => { leave(); reject(abortError()); };
    signal?.addEventListener('abort', off, { once: true });
    mine.done.then(
      (j) => { signal?.removeEventListener('abort', off); resolve(j); },
      (e) => { signal?.removeEventListener('abort', off); reject(e); },
    );
  });
  return { terminal, leave };
}

/** Number of poll loops running right now (for tests: one per job id). */
export function activeJobWatches(): number { return watches.size; }

async function followAccepted<T>(url: string, first: RawAnswer, o: RequestOptions): Promise<T> {
  const startedAt = visibleNow();
  let accepted = first.body as JobAccepted;
  let job: JobStatus | null = null;
  for (;;) {
    const report = (still = false) => o.onPending?.(pendingFrom(accepted, job, startedAt, still));
    report();
    const waitMs = accepted.poll_after_ms ?? (accepted.retry_after_s ? accepted.retry_after_s * 1000 : POLL_FIRST_MS);
    const left = POLL_CAP_MS - (visibleNow() - startedAt);
    if (left <= 0) { report(true); throw stillWorking(url, accepted, job); }

    if (accepted.status === 'pending' && accepted.status_url && accepted.job_id) {
      // Poll the job on Nest (it answers while Python restarts). Own cap per caller.
      const cap = new AbortController();
      const onOuter = () => cap.abort();
      o.signal?.addEventListener('abort', onOuter, { once: true });
      const w = watchJob(accepted.job_id, serverUrl(accepted.status_url), waitMs,
        (j) => { job = j; report(); }, cap.signal);
      let capped = false;
      const capTimer = setInterval(() => {
        if (visibleNow() - startedAt >= POLL_CAP_MS) { capped = true; cap.abort(); }
      }, 500);
      let done: JobStatus;
      try { done = await w.terminal; }
      catch (e) {
        if (capped) { report(true); throw stillWorking(url, accepted, job); }
        throw e;
      } finally { clearInterval(capTimer); o.signal?.removeEventListener('abort', onOuter); }
      job = done;
      if (done.status !== 'succeeded') throw jobFailed(url, done);
      // Succeeded: repeat the original request, which now answers 200 from the cache.
      const again = await rawFetch(done.result_url ? serverUrl(done.result_url) : accepted.result_url ? serverUrl(accepted.result_url) : url, { ...o, follow: false });
      if (again.ok && again.status !== 202) return again.body as T;
      if (again.status === 202 && isJobAccepted(again.body)) { accepted = again.body; job = null; continue; }
      throw failFor(url, again, o.session);
    }

    // warming (or a pending answer with no job to poll): ask again after the server's delay.
    await sleepVisible(waitMs, o.signal);
    const again = await rawFetch(accepted.result_url ? serverUrl(accepted.result_url) : url, { ...o, follow: false });
    if (again.ok && again.status !== 202) return again.body as T;
    if (again.status === 202 && isJobAccepted(again.body)) { accepted = again.body; continue; }
    throw failFor(url, again, o.session);
  }
}

function stillWorking(url: string, a: JobAccepted, job: JobStatus | null): HttpError {
  return new HttpError(202, url, 'still working', {
    kind: a.status === 'warming' ? 'warming' : 'pending', code: 'still_working', job,
    english: 'Still working. You can leave this page; the result will be ready when you come back.',
  });
}

function jobFailed(url: string, j: JobStatus): HttpError {
  const code = j.error?.code ?? (j.status === 'cancelled' ? 'cancelled_by_admin' : 'internal_error');
  return new HttpError(500, url, j.error?.message ?? `job ${j.id} ${j.status}`, {
    kind: 'error', code, rid: j.rid, job: j, english: j.error?.message,
    params: { retryable: j.error?.retryable ?? false },
  });
}

// ---- the request ------------------------------------------------------------------------------------------

/** Wait the server's number, clamped to 1..60 s (error-and-states.md, `busy`). */
export function busyWaitS(e: HttpError): number {
  return Math.min(60, Math.max(1, Math.round(e.retryAfterS ?? 2)));
}

/**
 * Make one request and return its JSON body, or throw an HttpError / TimeoutError.
 * See the file header for the retry, polling and session rules.
 */
export async function request<T>(rawUrl: string, o: RequestOptions = {}): Promise<T> {
  const url = toGatewayUrl(rawUrl);
  const method = (o.method ?? 'GET').toUpperCase();
  const safe = SAFE.test(method);
  const follow = o.follow ?? safe;
  let csrfRetried = false;
  let busyTries = 0;
  let unavailTried = false;
  for (;;) {
    const a = await rawFetch(url, o);
    if (a.status === 202 && isJobAccepted(a.body)) {
      if (follow) return followAccepted<T>(url, a, o);
      return a.body as unknown as T;
    }
    if (a.ok) return a.body as T;

    const err = failFor(url, a, o.session);
    if (err.kind === 'auth') throw err;
    if (err.status === 403 && err.code === 'csrf_required' && !csrfRetried) {
      csrfRetried = true;
      try { await handlers.refreshSession?.(); } catch { /* the repeat will say what is wrong */ }
      continue;
    }
    // A per-user rate limit (429 rate_limited) is retried ONCE, and only when the wait is short:
    // every retry spends the same budget, and a page waiting 40 s on a skeleton is worse than
    // its error state with a retry button. Other busy answers keep their 3 retries.
    const rateLimited = err.code === 'rate_limited';
    const maxBusy = rateLimited ? (busyWaitS(err) <= 15 ? 1 : 0) : 3;
    if (err.kind === 'busy' && safe && busyTries < maxBusy) {
      busyTries++;
      const waitS = busyWaitS(err);
      o.onBusy?.({ waitS, attempt: busyTries });
      await sleep(waitS * 1000, o.signal);
      continue;
    }
    if (err.kind === 'unavailable' && safe && !unavailTried) {
      unavailTried = true;
      await sleep(2000, o.signal);
      continue;
    }
    throw err;
  }
}

/**
 * GET a JSON body (kept for the Lab code that calls it): the request above with a GET.
 * A 202 is followed (see the header); `onPending` reports it.
 */
export async function getJson<T>(url: string, opts: { signal?: AbortSignal; timeoutMs?: number;
  onPending?: RequestOptions['onPending']; onBusy?: RequestOptions['onBusy'] } = {}): Promise<T> {
  const gw = toGatewayUrl(url);
  if (SHARED_GET.test(gw)) return sharedGet<T>(gw, opts.signal, opts.timeoutMs);
  return request<T>(url, { method: 'GET', ...opts });
}

/**
 * ONE copy of the slow-changing facts every page asks for (the data date and AI grains in
 * /api/m/lab/meta, the price targets): the shell, Home, Market, Learn and Signals each called
 * them on mount, 2 to 5 times per page load (final gate, leftover). Concurrent callers share
 * the one request in flight, and a success is reused for SHARED_TTL_MS; a failure is not kept,
 * so the next caller asks again. A caller's abort only detaches that caller, never the shared
 * request. `clearSharedGets()` empties it (sign-out).
 */
const SHARED_GET = /^\/api\/m\/lab\/(meta|targets)(\?|$)/;
const SHARED_TTL_MS = 60_000;
const shared = new Map<string, { at: number; p: Promise<unknown> }>();

export function clearSharedGets(): void { shared.clear(); }

function sharedGet<T>(url: string, signal?: AbortSignal, timeoutMs?: number): Promise<T> {
  const now = Date.now();
  let hit = shared.get(url);
  if (!hit || now - hit.at > SHARED_TTL_MS) {
    const p = request<unknown>(url, { method: 'GET', timeoutMs });
    hit = { at: now, p };
    shared.set(url, hit);
    const mine = hit;
    p.catch(() => { if (shared.get(url) === mine) shared.delete(url); });
  }
  const p = hit.p as Promise<T>;
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then((v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); });
  });
}

export function postJson<T>(url: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}): Promise<T> {
  return request<T>(url, { ...opts, method: 'POST', body: body ?? {} });
}

/** Nest's own route: `nest('/auth/me')`. */
export function nestGet<T>(path: string, opts: Omit<RequestOptions, 'method'> = {}): Promise<T> {
  return request<T>(apiUrl(path), { ...opts, method: 'GET' });
}

/**
 * The precise reason of a refused request. The report engine's contract errors (invalid_vin, invalid_module,
 * confirm_required, too_many_reports, already_finished) are moving into the closed ERROR_CODES set as the
 * error `code`; older servers send a generic code and name them in `params.reason` (backend
 * reports/report-request.ts). Both shapes are read: a report code in `code` wins, then `params.reason`,
 * then the code. `undefined` for anything that is not an HttpError.
 */
export const REPORT_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_vin', 'invalid_module', 'confirm_required', 'too_many_reports', 'already_finished',
]);
export function errorReason(e: unknown): string | undefined {
  if (!(e instanceof HttpError)) return undefined;
  if (e.code && REPORT_ERROR_CODES.has(e.code)) return e.code;
  const r = e.params?.reason;
  return typeof r === 'string' && r ? r : e.code;
}

/**
 * What kind of failure an error is, so the screen can say it in words. An HttpError says it
 * itself (400, 422 and the generic 5xx read as `http`); a timeout and a failed fetch are
 * told apart by their type; a string that came through useApi's `String(err)` is read by
 * its text.
 */
export function failKind(e: unknown): FailKind {
  if (e instanceof TimeoutError) return 'timeout';
  if (e instanceof HttpError) return e.kind === 'error' || e.kind === 'invalid' ? 'http' : e.kind;
  const s = String(e);
  if (/timeout/i.test(s)) return 'timeout';
  if (e instanceof TypeError || /Failed to fetch|NetworkError|Load failed|ECONNREFUSED/i.test(s)) return 'unreachable';
  // "HttpError: 503 busy: ..." / "Error: 404 /api/x": status, then the code when there is one.
  const m = /^\s*(?:\w*Error: )?(\d{3})(?:\s+([a-z][a-z_]*))?/.exec(s);
  if (m) {
    const k = classify(Number(m[1]), m[2]);
    return k === 'error' || k === 'invalid' ? 'http' : k;
  }
  return 'other';
}
