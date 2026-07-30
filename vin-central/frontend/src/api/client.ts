import type { CollectResult, RunRow, VehicleDetail, VehicleList } from './types';

/** Friendly error with the backend's message extracted. */
export class ApiError extends Error {}

async function req<T>(path: string, opts?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...opts,
    });
  } catch {
    throw new ApiError("Can't reach the server. Is the backend running?");
  }
  const text = await res.text();
  const body = text ? safeParse(text) : null;
  if (!res.ok) {
    const msg = body?.message
      ? Array.isArray(body.message)
        ? body.message.join(', ')
        : body.message
      : `Something went wrong (HTTP ${res.status}).`;
    throw new ApiError(msg);
  }
  return body as T;
}

function safeParse(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export const api = {
  listVehicles: (search: string, page = 1, source = '') =>
    req<VehicleList>(
      `/vehicles?search=${encodeURIComponent(search)}&page=${page}` +
        (source ? `&source=${encodeURIComponent(source)}` : ''),
    ),

  getVehicle: (vin: string) => req<VehicleDetail>(`/vehicles/${encodeURIComponent(vin)}`),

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
    req<{ cached: boolean; photoCount?: number }>(`/autohelperbot/collect?force=${force}`, {
      method: 'POST',
      body: JSON.stringify({ vin }),
    }),

  carfaxPdfUrl: (vin: string) => `/api/carfax/${encodeURIComponent(vin)}/pdf`,

  runs: (vin?: string) =>
    req<RunRow[]>(`/runs?limit=${vin ? 50 : 30}${vin ? `&vin=${encodeURIComponent(vin)}` : ''}`),
};
