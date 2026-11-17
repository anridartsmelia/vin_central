import type { NextFunction, Request, Response } from 'express';
import { buildEntries } from './audit-entries';
import { matchAuditRule } from './audit-rules';
import { auditSubject, AuditedRequest, withCoalescing } from './audit-recorder';
import { AuditService } from './audit.service';

/**
 * The refusals the interceptor never sees. A guard that answers 403 (forbidden_role, csrf_required, delete_requires_superadmin)
 * stops the request before any interceptor runs, so an expert trying `PATCH /api/users/7` would leave no trace. This middleware
 * waits for the end of the response and, when the status is 403 and the route is an audited one that nobody wrote a row for,
 * writes a `denied` row for the signed-in user.
 *
 * 401 is deliberately not recorded: it means "no valid session" (an expired tab, a scanner hitting every URL), there is no user
 * to name, and the request log already has the line. The exception is login, whose refusals are written by the interceptor.
 */
export function auditDeniedMiddleware(audit: AuditService, cookieName: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.once('finish', () => {
      if (res.statusCode !== 403) return;
      const r = req as unknown as AuditedRequest;
      if (r.auditDone) return;
      const hit = matchAuditRule(r);
      if (!hit) return;
      // The reason (forbidden_role, csrf_required, ...) is in the response body, which is not readable here; the status is enough
      // to find the request, and the request log line of the same rid says which route it was.
      const out = { outcome: 'denied' as const, status: 403 };
      void audit.recordMany(withCoalescing(buildEntries(auditSubject(r, hit, cookieName), hit, out), hit, out));
      r.auditDone = true;
    });
    next();
  };
}
