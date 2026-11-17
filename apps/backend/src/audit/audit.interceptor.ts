import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { catchError, from, mergeMap, Observable, throwError } from 'rxjs';
import { apiError } from '../common/api-error';
import { outcomeForStatus } from './audit-entries';
import { AuditedRequest, AuditRecorder, describeError } from './audit-recorder';
import { matchAuditRule } from './audit-rules';
import { AuditService } from './audit.service';

export { AuditedRequest } from './audit-recorder';

/**
 * Writes the audit row of every request that route-policy.json marks audit = vin, dealer, login or admin_write (audit-rules.ts).
 *
 * It runs after the guards, so a request reaching it is authenticated and allowed. The row is written BEFORE the answer leaves,
 * which gives two properties the compliance rule needs: when the client has its answer the row exists, and a VIN or dealer READ
 * whose row cannot be stored is not served at all (AUDIT_FAIL_CLOSED, default true: 500 internal_error, nothing returned).
 * A write (POST, PATCH, DELETE) has already happened when the row is written, so a failure there is logged and counted, not
 * turned into an error that would make the caller repeat a change.
 * Refusals by a guard (403 csrf_required, forbidden_role) never reach an interceptor: AuditDeniedMiddleware records those.
 * A handler that streams its answer must record first (AuditRecorder.record) because this interceptor runs when the handler returns.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly recorder: AuditRecorder;

  constructor(
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    // stateless, so a second instance beside the injectable one is harmless
    this.recorder = new AuditRecorder(audit, config);
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<AuditedRequest>();
    const hit = matchAuditRule(req);
    if (!hit) return next.handle();
    const refuseUnrecorded = this.audit.failClosed && (req.method === 'GET' || req.method === 'HEAD') && (hit.rule.cls === 'vin' || hit.rule.cls === 'dealer');

    return next.handle().pipe(
      // A handler error is audited as a refusal or an error, then rethrown untouched for the exception filter.
      catchError((err: unknown) => {
        const { status, code } = describeError(err);
        return from(this.recorder.recordHit(req, hit, { outcome: outcomeForStatus(status), status, code })).pipe(mergeMap(() => throwError(() => err)));
      }),
      mergeMap(async (data: unknown) => {
        const stored = await this.recorder.recordHit(req, hit, { outcome: 'ok', data });
        if (!stored && refuseUnrecorded) throw apiError(500, 'internal_error', 'The request could not be completed.');
        return data;
      }),
    );
  }
}
