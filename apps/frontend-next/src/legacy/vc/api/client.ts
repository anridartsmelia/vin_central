/**
 * vin-central's API client, adapted to the platform.
 *
 * Same exported names and types as apps/frontend/src/api/client.ts (`api`, `req`, `ApiError`,
 * `waitForWorkerJob`, `tokenStore`, `setUnauthorizedHandler`), so a ported screen keeps its calls
 * unchanged. What is different underneath:
 *
 *  - every call goes through the kit's `request` (kit/http.ts): base `/api` (kit/apiBase), the
 *    session cookie (`credentials: 'include'`), `X-VC-Csrf: 1` on every non-GET, the 403
 *    csrf_required reload-and-repeat, the busy/unavailable retries of a GET;
 *  - there is NO token: `tokenStore` is a no-op kept so old imports compile; nothing is read
 *    from or written to localStorage;
 *  - a 401 goes to the app's session-expired flow (AuthProvider's onUnauthorized: the sign-in
 *    page, then back to the same hash route). `setUnauthorizedHandler` is a no-op;
 *  - a failure is an `ApiError` carrying the platform error contract
 *    (docs/contracts/error-and-states.md): `status`, `kind`, `code`, `rid`, `retryAfterS`, and
 *    `message` = the server's English sentence (what vin-central screens already show).
 *    `cause` is the kit's HttpError / TimeoutError, for screens moving to the kit's states.
 */
import { apiUrl } from '../../../kit/apiBase';
import { HttpError, TimeoutError, request, type ErrorKind } from '../../../kit/http';
import type {
  AuthUser, CollectNewResult, CollectResult, MyautoAnalytics, MyautoListing, MyautoStats,
  MyLookup, Role, RunRow, UserRow, VehicleDetail, VehicleList, WorkerJobRow,
  AiAssessment, AiFeedbackState, AiFeedbackStats, AiMarkInput, AiReadiness,
  AiTranslation, Lang,
} from './types';
import type { ModuleOverrides } from '../ui/modules';

/** Friendly error with the backend's message extracted (and the platform contract fields). */
export class ApiError extends Error {
  kind: ErrorKind | 'timeout' | 'unreachable';
  code?: string;
  rid?: string;
  retryAfterS?: number;
  constructor(
    message: string,
    public status = 0,
    meta: { kind?: ApiError['kind']; code?: string; rid?: string; retryAfterS?: number; cause?: unknown } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = meta.kind ?? 'error';
    this.code = meta.code;
    this.rid = meta.rid;
    this.retryAfterS = meta.retryAfterS;
    if (meta.cause !== undefined) (this as { cause?: unknown }).cause = meta.cause;
  }
}

/** Kept for import compatibility only: the platform session is an HttpOnly cookie. */
export const tokenStore = {
  get: (): string | null => null,
  set: (_t: string): void => {},
  clear: (): void => {},
};

/** Kept for import compatibility only: a 401 is handled by the app's AuthProvider. */
export const setUnauthorizedHandler = (_fn: () => void): void => {};

/** GETs wait a minute; writes (collect, AI assess, scrapes) can take minutes, as they did before. */
const GET_TIMEOUT_MS = 60_000;
const WRITE_TIMEOUT_MS = 15 * 60_000;

function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof HttpError) {
    const msg = e.english ?? (e.status ? `Something went wrong (HTTP ${e.status}).` : e.message);
    return new ApiError(msg, e.status, { kind: e.kind, code: e.code, rid: e.rid, retryAfterS: e.retryAfterS, cause: e });
  }
  if (e instanceof TimeoutError) {
    return new ApiError('The server took too long to answer. Try again.', 0, { kind: 'timeout', cause: e });
  }
  if (e instanceof DOMException && e.name === 'AbortError') throw e;
  return new ApiError("Can't reach the server.", 0, { kind: 'unreachable', cause: e });
}

/** The body of an old-style RequestInit: a JSON string is parsed back, the kit serialises it. */
function bodyOf(b: RequestInit['body']): unknown {
  if (b === undefined || b === null) return undefined;
  if (typeof b === 'string') {
    try { return JSON.parse(b); } catch { return b; }
  }
  return b;
}

/** One call to a Nest route, e.g. `req<VehicleList>('/vehicles?page=1')`. Same signature as before. */
export async function req<T>(path: string, opts?: RequestInit): Promise<T> {
  const method = (opts?.method ?? 'GET').toUpperCase();
  const safe = method === 'GET' || method === 'HEAD';
  const headers: Record<string, string> = {};
  if (opts?.headers) new Headers(opts.headers).forEach((v, k) => { if (k.toLowerCase() !== 'authorization') headers[k] = v; });
  let body = bodyOf(opts?.body);
  // The kit only sends a body it can serialise; a write with none still sends {} (Nest expects JSON).
  if (!safe && body === undefined) body = {};
  try {
    return await request<T>(apiUrl(path), {
      method,
      body,
      headers,
      signal: opts?.signal ?? undefined,
      timeoutMs: safe ? GET_TIMEOUT_MS : WRITE_TIMEOUT_MS,
      // A failed sign-in is an answer, not a lost session.
      session: !path.startsWith('/auth/login'),
    });
  } catch (e) {
    throw toApiError(e);
  }
}

/**
 * Same auth and error handling as req(), but for a binary body (CarFax PDF). The cookie goes
 * with it; a 401 is handed to the session flow by asking /auth/me through the kit.
 */
async function reqBlob(path: string): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { credentials: 'include' });
  } catch (e) {
    throw toApiError(e);
  }
  if (res.status === 401) {
    try { await request(apiUrl('/auth/me')); } catch { /* the kit has shown the sign-in page */ }
  }
  if (!res.ok) {
    let body: { message?: string | string[]; code?: string; rid?: string } | null = null;
    try { body = JSON.parse(await res.text()); } catch { body = null; }
    const m = body?.message;
    const msg = Array.isArray(m) ? m.join(', ') : m;
    throw new ApiError(msg ?? `Could not load the file (HTTP ${res.status}).`, res.status, {
      code: body?.code, rid: body?.rid ?? res.headers.get('X-Request-Id') ?? undefined,
    });
  }
  return res.blob();
}

export const api = {
  // ---- auth ----
  login: (email: string, password: string) =>
    req<{ user: AuthUser }>(`/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => req<AuthUser>(`/auth/me`),

  // ---- users (superadmin/admin) ----
  listUsers: () => req<UserRow[]>(`/users`),
  createUser: (input: { email: string; password: string; name?: string; role: Role }) =>
    req<UserRow>(`/users`, { method: 'POST', body: JSON.stringify(input) }),
  updateUser: (id: number, input: Partial<{ name: string; role: Role; isActive: boolean; password: string }>) =>
    req<UserRow>(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteUser: (id: number) => req<{ deleted: boolean }>(`/users/${id}`, { method: 'DELETE' }),

  listVehicles: (search: string, page = 1, source = '') =>
    req<VehicleList>(
      `/vehicles?search=${encodeURIComponent(search)}&page=${page}` +
        (source ? `&source=${encodeURIComponent(source)}` : ''),
    ),

  getVehicle: (vin: string) => req<VehicleDetail>(`/vehicles/${encodeURIComponent(vin)}`),

  submitVin: (vin: string, force = false) =>
    req<any>(`/collect/submit?force=${force}`, {
      method: 'POST',
      body: JSON.stringify({ vin }),
    }),

  collectVin: (vin: string, force = false) =>
    req<CollectResult>(`/collect/vin?force=${force}`, {
      method: 'POST',
      body: JSON.stringify({ vin }),
    }),

  importCsv: (source: 'copart' | 'iaai') =>
    req<{ rows: number; skipped: number }>(`/import/${source}`, { method: 'POST' }),

  scrape: (source: 'copart' | 'iaai' | 'autoastat', vin?: string) =>
    req<{ message: string }>(`/scrape/${source}`, {
      method: 'POST',
      body: JSON.stringify(vin ? { vin } : {}),
    }),

  collectCarfax: (vin: string, force = false) =>
    req<{ status: string; cached: boolean }>(`/carfax/collect?force=${force}`, {
      method: 'POST',
      body: JSON.stringify({ vin }),
    }),

  collectAutohelperbot: (vin: string, force = false) =>
    req<{ vin: string; cached: boolean; queued?: boolean; jobId?: number; message?: string }>(
      `/autohelperbot/collect?force=${force}`,
      { method: 'POST', body: JSON.stringify({ vin }) },
    ),

  carfaxPdf: (vin: string) => reqBlob(`/carfax/${encodeURIComponent(vin)}/pdf`),

  // ---- interface layout ----
  // Readable by everyone: it decides what the report looks like. Writable by
  // admins only, which the backend enforces — this is only the call.
  layout: () => req<{ modules: ModuleOverrides }>(`/layout`),
  setLayout: (modules: ModuleOverrides) =>
    req<{ modules: ModuleOverrides }>(`/layout`, {
      method: 'PATCH',
      body: JSON.stringify({ modules }),
    }),

  // ---- settings / spend cap ----
  settings: () => req<any>(`/settings`),
  spendStatus: () => req<any>(`/settings/spend`),
  setSpendCap: (body: { monthlyUsd?: number; perUserMonthlyUsd?: number; enabled?: boolean }) =>
    req<any>(`/settings/spend-cap`, { method: 'PATCH', body: JSON.stringify(body) }),
  setCriteria: (body: any) =>
    req<any>(`/settings/sourcing-criteria`, { method: 'PATCH', body: JSON.stringify(body) }),

  // ---- discovery ----
  discoveryCandidates: (status = '') => req<any>(`/discovery/candidates?status=${status}`),
  discoveryStats: () => req<any>(`/discovery/stats`),
  discoveryScan: () => req<any>(`/discovery/scan`, { method: 'POST' }),
  setCandidateStatus: (id: number, status: string) =>
    req<any>(`/discovery/candidates/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  queueStats: () => req<any>(`/gathering/queue`),

  // ---- workers (scrape jobs) ----
  workerJobs: (limit = 50) => req<WorkerJobRow[]>(`/workers/jobs?limit=${limit}`),
  workerEnqueue: (source: string, args: Record<string, unknown> = {}) =>
    req<any>(`/workers/jobs`, { method: 'POST', body: JSON.stringify({ source, args }) }),
  workerCancel: (id: number) => req<any>(`/workers/jobs/${id}/cancel`, { method: 'POST' }),
  workerSchedules: () => req<any>(`/workers/schedules`),
  workerSetSchedule: (source: string, patch: Record<string, unknown>) =>
    req<any>(`/workers/schedules/${source}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  // ---- admin ----
  adminOverview: () => req<any>(`/admin/overview`),
  adminLookups: (search = '') => req<any[]>(`/admin/lookups?search=${encodeURIComponent(search)}`),

  // ---- gathering / my lookups ----
  myLookups: () => req<MyLookup[]>(`/my/lookups`),
  vinStatus: (vin: string) => req<any>(`/vehicles/${encodeURIComponent(vin)}/status`),
  statusVocabulary: () => req<{ statuses: string[]; labels: Record<string,string> }>(`/gathering/status-vocabulary`),

  // ---- myauto.ge ----
  myautoStats: () => req<MyautoStats>(`/myauto/stats`),
  myautoAnalytics: () => req<MyautoAnalytics>(`/myauto/analytics`),
  myautoListings: (search = '', page = 1) =>
    req<{ items: MyautoListing[]; total: number; page: number; pageSize: number }>(
      `/myauto/listings?search=${encodeURIComponent(search)}&page=${page}`),
  myautoOne: (carId: string) => req<any>(`/myauto/listings/${encodeURIComponent(carId)}`),
  myautoCollect: (maxPages = 40) =>
    req<CollectNewResult>(`/myauto/collect`, { method: 'POST', body: JSON.stringify({ maxPages }) }),

  // ---- AI assessments ----
  aiStatus: () => req<{ configured: boolean }>(`/ai/status`),
  aiAssess: (vin: string) =>
    req<AiAssessment>(`/ai/assess`, { method: 'POST', body: JSON.stringify({ vin }) }),
  aiAssessment: (id: number) => req<AiAssessment>(`/ai/assessments/${id}`),
  aiHistory: (vin?: string, limit = 50) =>
    req<AiAssessment[]>(`/ai/assessments?limit=${limit}${vin ? `&vin=${encodeURIComponent(vin)}` : ''}`),
  aiLatest: (vin: string) => req<AiAssessment | null>(`/ai/latest/${encodeURIComponent(vin)}`),
  aiReadiness: (vin: string) => req<AiReadiness>(`/ai/readiness/${encodeURIComponent(vin)}`),

  // Georgian is a separate artifact: null until the translation pass has run,
  // and re-runnable on its own without touching the assessment.
  aiTranslation: (id: number, lang: Lang = 'ka') =>
    req<AiTranslation | null>(`/ai/assessments/${id}/translation?lang=${lang}`),
  aiRetranslate: (id: number, lang: Lang = 'ka') =>
    req<AiTranslation>(`/ai/assessments/${id}/translation?lang=${lang}&force=true`, {
      method: 'POST',
    }),

  aiFeedback: (id: number) => req<AiFeedbackState>(`/ai/assessments/${id}/feedback`),
  aiMark: (id: number, input: AiMarkInput) =>
    req<AiFeedbackState>(`/ai/assessments/${id}/feedback`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  aiSaveReview: (
    id: number,
    input: { note?: string | null; correctedVerdict?: string | null; submit?: boolean },
  ) =>
    req<AiFeedbackState>(`/ai/assessments/${id}/review`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  aiFeedbackStats: () => req<AiFeedbackStats>(`/ai/feedback/stats`),
  aiFeedbackExport: (limit = 1000) =>
    req<Record<string, unknown>[]>(`/ai/feedback/export?limit=${limit}`),

  runs: (vin?: string) =>
    req<RunRow[]>(`/runs?limit=${vin ? 50 : 30}${vin ? `&vin=${encodeURIComponent(vin)}` : ''}`),
};

const TERMINAL_JOB_STATUSES = ['success', 'error', 'cancelled'];

/**
 * Poll the scrape-job queue until a job reaches a terminal state.
 * Scrapes run on the worker fleet, so "trigger" endpoints return a jobId and
 * the UI watches it — this is the shared watcher.
 */
export async function waitForWorkerJob(
  jobId: number,
  { intervalMs = 3000, timeoutMs = 30 * 60_000 }: { intervalMs?: number; timeoutMs?: number } = {},
): Promise<WorkerJobRow> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const jobs = await api.workerJobs(50);
    const job = jobs.find((j) => j.id === jobId);
    if (job && TERMINAL_JOB_STATUSES.includes(job.status)) return job;
  }
  throw new ApiError('The job is taking unusually long — check Admin → Workers for its status.');
}
