import { HttpException } from '@nestjs/common';
import { apiError, ERROR_CODES, ErrorCode, ErrorDetail } from '../common/api-error';
import { defaultCodeForStatus } from '../common/exception.filter';

/**
 * What the gateway makes of an upstream answer that is an error, so the browser sees ONE error body whatever answered
 * (docs/contracts/error-and-states.md sections 1 and 3).
 *
 *   platform upstream (the merged Python app):
 *     401 of any kind        502 upstream_auth_failed. A 401 from Python means the platform's own assertion was refused, not that the
 *                            user's session is bad; passing it on would log a working session out in a loop.
 *     an envelope with a code of the closed set, 4xx    passed on with its status and code (404 vin_not_found, 422 as_of_before_data,
 *                            429 route_class_full, 403 forbidden_role = policy drift)
 *     busy / models_unavailable / db_unavailable at 5xx passed on
 *     any other 5xx, or an answer that is not an envelope        502 upstream_error
 *   legacy upstream (the old services answer FastAPI's {"detail": ...}):
 *     404 on a VIN route     404 vin_not_found; other 404 not_found
 *     422 with a detail list 422 validation_failed with details [{field, issue, message}] (the echoed input is never copied)
 *     other 4xx              the status with the code of its class (bad_request ...) and the old message, cut to 300 characters
 *     any 5xx                502 upstream_error (the old message may hold a path or a trace and is never shown)
 */
export type UpstreamKind = 'legacy' | 'platform';

const KNOWN = new Set<string>(ERROR_CODES);
const PASS_AT_5XX = new Set<string>(['busy', 'models_unavailable', 'db_unavailable']);
const MESSAGE_MAX = 300;

/** A message safe to show: one line, cut, and never one that looks like a trace or a path. */
export function safeMessage(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!s) return fallback;
  if (/Traceback|File "|\bat [\w.<>]+ \(|\/home\/|\/Users\/|node_modules|postgres(ql)?:\/\//i.test(s)) return fallback;
  return s.length > MESSAGE_MAX ? `${s.slice(0, MESSAGE_MAX - 1)}…` : s;
}

function parseJson(body: Buffer): unknown {
  if (!body.length) return null;
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
}

/** FastAPI's detail list -> our details. `loc` is ["query", "unit"] or ["path", "vin"]; the field is the name, not the place. */
function detailsFromFastApi(detail: unknown[]): ErrorDetail[] {
  const out: ErrorDetail[] = [];
  for (const d of detail.slice(0, 20)) {
    if (!d || typeof d !== 'object') continue;
    const o = d as { loc?: unknown; type?: unknown; msg?: unknown };
    const loc = Array.isArray(o.loc) ? o.loc.filter((x) => typeof x === 'string' || typeof x === 'number') : [];
    const field = (loc.length > 1 ? loc.slice(1) : loc).join('.') || '_';
    const issue = typeof o.type === 'string' ? o.type.replace(/[^a-z0-9_]+/gi, '_').toLowerCase().slice(0, 60) : 'invalid';
    const e: ErrorDetail = { field: String(field).slice(0, 60), issue };
    const m = safeMessage(o.msg, '');
    if (m) e.message = m;
    out.push(e);
  }
  return out;
}

export interface UpstreamErrorInput {
  status: number;
  body: Buffer;
  kind: UpstreamKind;
  /** The route id, so a 404 on a VIN route can say vin_not_found. */
  routeId: string;
  /** The upstream's Retry-After in seconds, when it sent a number. */
  retryAfterS?: number;
}

/** The exception the gateway throws (and the exception filter renders) for an error answer of an upstream. */
export function errorFromUpstream(i: UpstreamErrorInput): HttpException {
  const j = parseJson(i.body) as Record<string, unknown> | null;
  const obj = j && typeof j === 'object' && !Array.isArray(j) ? j : null;

  if (i.kind === 'platform') {
    if (i.status === 401) {
      return apiError(502, 'upstream_auth_failed', 'The models service did not accept this platform’s own credentials. Your session is fine; this is for the operators.');
    }
    const code = typeof obj?.code === 'string' && KNOWN.has(obj.code) ? (obj.code as ErrorCode) : null;
    if (code && i.status >= 400 && i.status < 500) {
      return apiError(i.status, code, safeMessage(obj?.message, 'The request was refused.'), extraOf(obj, i.retryAfterS));
    }
    if (code && i.status >= 500 && PASS_AT_5XX.has(code)) {
      return apiError(i.status, code, safeMessage(obj?.message, 'The service is not available right now.'), extraOf(obj, i.retryAfterS ?? (code === 'busy' ? 5 : undefined)));
    }
    if (i.status >= 400 && i.status < 500) {
      // a 4xx that is not our envelope (a proxy in between, an unknown framework answer)
      return apiError(i.status, defaultCodeForStatus(i.status), safeMessage(obj?.detail ?? obj?.message, 'The request was refused.'), i.status === 429 ? { retryAfterS: i.retryAfterS ?? 5 } : {});
    }
    return apiError(502, 'upstream_error', 'The models service answered with an error. Try again; if it persists, quote the request id.');
  }

  // legacy
  if (i.status >= 500) return apiError(502, 'upstream_error', 'The service answered with an error. Try again; if it persists, quote the request id.');
  if (i.status === 404) {
    if (i.routeId.startsWith('vin.')) return apiError(404, 'vin_not_found', 'That VIN is not in vin-central yet.');
    return apiError(404, 'not_found', safeMessage(obj?.detail, 'We could not find that.'));
  }
  if (i.status === 422 && obj && Array.isArray(obj.detail)) {
    const details = detailsFromFastApi(obj.detail);
    const message = details.map((d) => d.message ?? `${d.field}: ${d.issue}`).join('; ') || 'The request is not valid.';
    return apiError(422, 'validation_failed', safeMessage(message, 'The request is not valid.'), { details });
  }
  const msg = Array.isArray(obj?.detail) ? 'The request is not valid.' : safeMessage(obj?.detail ?? obj?.message, 'The request was refused.');
  return apiError(i.status, defaultCodeForStatus(i.status), msg, i.status === 429 ? { retryAfterS: i.retryAfterS ?? 5 } : {});
}

function extraOf(obj: Record<string, unknown> | null, retryAfterS?: number): { params?: Record<string, unknown>; details?: ErrorDetail[]; retryAfterS?: number } {
  const e: { params?: Record<string, unknown>; details?: ErrorDetail[]; retryAfterS?: number } = {};
  if (obj?.params && typeof obj.params === 'object' && !Array.isArray(obj.params)) e.params = obj.params as Record<string, unknown>;
  if (Array.isArray(obj?.details)) {
    const d = (obj?.details as unknown[]).filter((x): x is ErrorDetail => !!x && typeof (x as ErrorDetail).field === 'string' && typeof (x as ErrorDetail).issue === 'string');
    if (d.length) e.details = d;
  }
  const ra = typeof obj?.retry_after_s === 'number' ? obj.retry_after_s : retryAfterS;
  if (ra !== undefined) e.retryAfterS = ra;
  return e;
}

/** True for an upstream status the stale-on-error cache covers: the upstream is failing, not saying no. */
export function isUpstreamFailureStatus(kind: UpstreamKind, status: number): boolean {
  return status >= 500 || (kind === 'platform' && status === 401);
}
