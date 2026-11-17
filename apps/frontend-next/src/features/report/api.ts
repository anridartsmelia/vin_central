import { apiUrl } from '../../kit/apiBase';
import { request } from '../../kit/http';
import type { CreateAnswer, Estimate, Report, ReportList, ReportRequest } from './types';
import * as mock from './mock';

/**
 * The report's calls (docs/contracts/vin-report.md section 3), all Nest routes under /api with the
 * cookie session; the kit's request() adds X-VC-Csrf on POST and turns every failure into an
 * HttpError of the one error body.
 *
 * `?mock=1` on any #/report address switches this module to the typed in-browser mock (mock.ts) for
 * the rest of the page's life: no request leaves the browser, nothing is spent. It exists so the
 * screens can be built and screenshotted before the backend's reports module is deployed; the page
 * says "Sample data" while it is on.
 */
let mockOn = false;
export function setMock(on: boolean) { if (on) mockOn = true; }
export function isMock() { return mockOn; }

export interface VehicleHit { vin: string; year: number | null; make: string | null; model: string | null }

export const reportsApi = {
  create(body: ReportRequest, signal?: AbortSignal): Promise<CreateAnswer> {
    if (mockOn) return mock.create(body);
    // A 202 here is the report's own accepted answer, not a compute job: never followed.
    return request<CreateAnswer>(apiUrl('/reports'), { method: 'POST', body, signal, follow: false });
  },
  estimate(body: ReportRequest, signal?: AbortSignal): Promise<Estimate> {
    if (mockOn) return mock.estimate(body);
    return request<Estimate>(apiUrl('/reports/estimate'), { method: 'POST', body, signal, follow: false });
  },
  get(id: string, signal?: AbortSignal): Promise<Report> {
    if (mockOn) return mock.get(id);
    return request<Report>(apiUrl('/reports/' + encodeURIComponent(id)), { signal, follow: false });
  },
  list(q: { mine: boolean; vin?: string; page: number; size: number }, signal?: AbortSignal): Promise<ReportList> {
    if (mockOn) return mock.list(q);
    const p = new URLSearchParams({ mine: q.mine ? '1' : '0', page: String(q.page), size: String(q.size) });
    if (q.vin) p.set('vin', q.vin);
    return request<ReportList>(apiUrl('/reports?' + p.toString()), { signal });
  },
  cancel(id: string): Promise<{ id: string; status: string }> {
    if (mockOn) return mock.cancel(id);
    return request<{ id: string; status: string }>(apiUrl('/reports/' + encodeURIComponent(id) + '/cancel'), { method: 'POST', body: {}, follow: false });
  },
  /** The vehicles typeahead: GET /api/vehicles?search= (the vehicles list's own search). */
  async vehicles(q: string, signal?: AbortSignal): Promise<VehicleHit[]> {
    if (mockOn) return mock.vehicles(q);
    const p = new URLSearchParams({ search: q, page: '1', pageSize: '8' });
    const r = await request<{ items: VehicleHit[] }>(apiUrl('/vehicles?' + p.toString()), { signal, timeoutMs: 8000 });
    return (r.items ?? []).slice(0, 8);
  },
};
