import { API_BASE_URL } from '../config';
import type {
  AuthUser, CollectNewResult, CollectResult, MyautoAnalytics, MyautoListing, MyautoStats,
  MyLookup, Role, RunRow, UserRow, VehicleDetail, VehicleList, WorkerJobRow,
  AiAssessment, AiFeedbackState, AiFeedbackStats, AiMarkInput, AiReadiness,
  AiTranslation, Lang,
} from './types';
import type { ModuleOverrides } from '../ui/modules';

/** Friendly error with the backend's message extracted. */
export class ApiError extends Error {
  constructor(message: string, public status = 0) {
    super(message);
  }
}

const TOKEN_KEY = 'vc.token';
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/** Called when the API rejects our token, so the app can bounce to login. */
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

export async function req<T>(path: string, opts?: RequestInit): Promise<T> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError("Can't reach the server. Is the backend running?");
  }
  const text = await res.text();
  const body = text ? safeParse(text) : null;
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    tokenStore.clear();
    onUnauthorized?.();
  }
  if (!res.ok) {
    const msg = body?.message
      ? Array.isArray(body.message)
        ? body.message.join(', ')
        : body.message
      : `Something went wrong (HTTP ${res.status}).`;
    throw new ApiError(msg, res.status);
  }
  return body as T;
}

/**
 * Same auth and error handling as req(), but for a binary body. A plain
 * <a href> cannot carry the Authorization header, so guarded file routes have
 * to be fetched rather than linked.
 */
async function reqBlob(path: string): Promise<Blob> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError("Can't reach the server. Is the backend running?");
  }
  if (res.status === 401) {
    tokenStore.clear();
    onUnauthorized?.();
  }
  if (!res.ok) {
    const body = safeParse(await res.text());
    throw new ApiError(body?.message ?? `Could not load the file (HTTP ${res.status}).`, res.status);
  }
  return res.blob();
}

function safeParse(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export const api = {
  // ---- auth ----
  login: (email: string, password: string) =>
    req<{ accessToken: string; user: AuthUser }>(`/auth/login`, {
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
