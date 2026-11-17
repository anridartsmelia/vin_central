import { HttpException } from '@nestjs/common';
import { STATUS_CODES } from 'http';

/**
 * The closed set of `code` values every non-2xx answer under /api carries
 * (docs/contracts/error-and-states.md section 2, schemas/common.schema.json
 * errorCode). A new code is added there and here in the same change.
 */
export const ERROR_CODES = [
  'bad_request',
  'ai_not_configured',
  'provider_not_configured',
  'auth_required',
  'session_expired',
  'account_disabled',
  'invalid_credentials',
  'service_token_invalid',
  'assertion_missing',
  'assertion_invalid',
  'assertion_expired',
  'forbidden_role',
  'csrf_required',
  'service_scope',
  'delete_requires_superadmin',
  'not_found',
  'vin_not_found',
  'job_not_found',
  'promote_gate_failed',
  'payload_too_large',
  'validation_failed',
  'as_of_invalid',
  'as_of_before_data',
  'login_throttled',
  'rate_limited',
  'concurrency_limited',
  'route_class_full',
  'internal_error',
  'upstream_error',
  'upstream_auth_failed',
  'busy',
  'models_unavailable',
  'db_unavailable',
  'upstream_timeout',
  // the Full VIN report (docs/contracts/vin-report.md); params.reason repeats the code for clients written before 2026-10-21
  'invalid_vin',
  'invalid_module',
  'confirm_required',
  'too_many_reports',
  'already_finished',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorDetail {
  field: string;
  issue: string;
  message?: string;
}

export interface ApiErrorExtra {
  /** Values the client needs to write the sentence in its own language. */
  params?: Record<string, unknown>;
  /** Validation only: one entry per wrong field. */
  details?: ErrorDetail[];
  /** 429 and 503 busy: seconds, equals the Retry-After header. */
  retryAfterS?: number;
}

/** The body of every error answer (schemas/error.schema.json). */
export interface ErrorEnvelope {
  statusCode: number;
  error: string;
  message: string;
  code: ErrorCode;
  rid: string;
  retry_after_s?: number;
  params?: Record<string, unknown>;
  details?: ErrorDetail[];
}

/** The HTTP reason phrase NestJS writes in `error` ("Not Found", "Payload Too Large"). */
export function reasonPhrase(status: number): string {
  return STATUS_CODES[status] ?? 'Error';
}

/**
 * An HttpException that already says which `code` it is. Throw this instead
 * of a bare ForbiddenException/UnauthorizedException wherever the contract
 * names a code; the exception filter (exception.filter.ts) renders it.
 */
export function apiError(
  status: number,
  code: ErrorCode,
  message: string,
  extra: ApiErrorExtra = {},
): HttpException {
  const body: Record<string, unknown> = { statusCode: status, error: reasonPhrase(status), message, code };
  if (extra.params) body.params = extra.params;
  if (extra.details) body.details = extra.details;
  if (extra.retryAfterS !== undefined) body.retry_after_s = Math.max(1, Math.ceil(extra.retryAfterS));
  return new HttpException(body, status);
}
