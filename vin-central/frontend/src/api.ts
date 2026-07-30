// Thin typed client for the vin-central backend (proxied at /api).

export interface SourceFlags {
  copart: number;
  iaai: number;
  apiauctions: boolean;
  nhtsa: boolean;
  carfax: boolean;
}
export interface VehicleListItem {
  vin: string;
  year: number | null;
  make: string | null;
  model: string | null;
  lastUpdated: string;
  sources: SourceFlags;
}
export interface VehicleList {
  items: VehicleListItem[];
  total: number;
  page: number;
  pageSize: number;
}
export interface RunRow {
  id: number;
  source: string;
  vin: string | null;
  status: 'running' | 'success' | 'error' | 'skipped';
  message: string | null;
  details: Record<string, unknown> | null;
  startedAt: string;
  finishedAt: string | null;
}

async function req<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = body?.message
      ? Array.isArray(body.message)
        ? body.message.join(', ')
        : body.message
      : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return body as T;
}

export const api = {
  listVehicles: (search: string, page = 1) =>
    req<VehicleList>(
      `/vehicles?search=${encodeURIComponent(search)}&page=${page}`,
    ),
  getVehicle: (vin: string) => req<any>(`/vehicles/${encodeURIComponent(vin)}`),
  collectVin: (vin: string, force = false) =>
    req<any>(`/collect/vin?force=${force}`, {
      method: 'POST',
      body: JSON.stringify({ vin }),
    }),
  importCsv: (source: 'copart' | 'iaai') =>
    req<any>(`/import/${source}`, { method: 'POST' }),
  scrape: (source: 'copart' | 'iaai' | 'autoastat', vin?: string) =>
    req<any>(`/scrape/${source}`, {
      method: 'POST',
      body: JSON.stringify(vin ? { vin } : {}),
    }),
  collectCarfax: (vin: string, force = false) =>
    req<any>(`/carfax/collect?force=${force}`, {
      method: 'POST',
      body: JSON.stringify({ vin }),
    }),
  carfaxPdfUrl: (vin: string) => `/api/carfax/${encodeURIComponent(vin)}/pdf`,
  runs: () => req<RunRow[]>(`/runs?limit=30`),
};
