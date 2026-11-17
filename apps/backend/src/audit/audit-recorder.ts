import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { bearerToken, readSessionConfig, sessionCookie } from '../auth/session';
import { isDbUnavailable } from '../common/exception.filter';
import { buildEntries, Outcome, ReqForAudit, unverifiedIdentity } from './audit-entries';
import { AuditHit, matchAuditRule } from './audit-rules';
import { AuditService } from './audit.service';

export type AuditedRequest = ReqForAudit & {
  method?: string;
  originalUrl?: string;
  params?: Record<string, unknown>;
  route?: { path?: unknown };
  cookies?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  /** Set once a row was written for this request, so no second writer (interceptor, end-of-response middleware) adds another. */
  auditDone?: boolean;
};

/**
 * The identity the audit row names: the guard's req.user when a guard authenticated the request. Without one, the claim of the
 * token the request carried, WITHOUT verifying it (marked in the row as detail.identity = unverified_token): that is the case for
 * logout (a public route, so that an expired session can still be cleared) and for a request the CSRF guard refused before the
 * JWT guard ran. Login never uses a token: its actor is the email that was typed.
 */
export function auditUser(req: AuditedRequest, hit: AuditHit, cookieName: string): ReqForAudit['user'] {
  if (req.user) return req.user;
  if (hit.rule.id === 'auth.login') return undefined;
  const token = bearerToken({ headers: req.headers } as never) ?? sessionCookie(req as never, cookieName);
  return unverifiedIdentity(token);
}

/** What the row is built from, taken from the request in one place (the recorder and the end-of-response middleware share it). */
export function auditSubject(req: AuditedRequest, hit: AuditHit, cookieName: string): ReqForAudit {
  return {
    rid: req.rid, ip: req.ip, query: req.query, body: req.body, user: auditUser(req, hit, cookieName), serviceClient: req.serviceClient,
    loginKnownAccount: req.loginKnownAccount,
  };
}

/** Status and error code of whatever a handler threw. */
export function describeError(err: unknown): { status: number; code?: string } {
  if (err instanceof HttpException) {
    const r = err.getResponse();
    const code = r && typeof r === 'object' && typeof (r as { code?: unknown }).code === 'string' ? (r as { code: string }).code : undefined;
    return { status: err.getStatus(), code };
  }
  if (isDbUnavailable(err)) return { status: 503, code: 'db_unavailable' };
  return { status: 500, code: 'internal_error' };
}

/** The login class: rows an outsider can provoke at will are coalesced, one per address and email per minute. */
export function withCoalescing(entries: ReturnType<typeof buildEntries>, hit: AuditHit, out: Outcome): ReturnType<typeof buildEntries> {
  if (hit.rule.cls === 'login' && out.code === 'login_throttled') {
    for (const e of entries) e.coalesce = { key: `login_throttled|${e.ip ?? ''}|${e.actor ?? ''}`, windowMs: 60_000 };
  }
  return entries;
}

/**
 * Writes the audit row of one request, once. Used by the interceptor, and available to a handler that STREAMS its answer (the
 * gateway): the interceptor runs after the handler returns, which for a streaming handler can be after the first byte, so such a
 * handler calls `await recorder.record(req, {outcome: 'ok'})` BEFORE it writes anything and answers 500 when the result is false.
 * The interceptor then finds `req.auditDone` and does not write a second row.
 */
@Injectable()
export class AuditRecorder {
  readonly cookieName: string;

  constructor(
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.cookieName = readSessionConfig(config).cookieName;
  }

  get failClosed(): boolean {
    return this.audit.failClosed;
  }

  /** null: the route is not an audited one (nothing was written). true or false: the row(s) were stored or not. */
  async record(req: AuditedRequest, out: Outcome): Promise<boolean | null> {
    const hit = matchAuditRule(req);
    if (!hit) return null;
    return this.recordHit(req, hit, out);
  }

  async recordHit(req: AuditedRequest, hit: AuditHit, out: Outcome): Promise<boolean> {
    if (req.auditDone) return true;
    req.auditDone = true;
    return this.audit.recordMany(withCoalescing(buildEntries(auditSubject(req, hit, this.cookieName), hit, out), hit, out));
  }
}
