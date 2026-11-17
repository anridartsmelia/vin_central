import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, Roles } from '../auth/decorators';
import { apiError } from '../common/api-error';
import { ReportsService } from './reports.service';

type AuditReq = Request & { rid?: string; auditDone?: boolean };

/**
 * The VIN report API (docs/contracts/vin-report.md section 3). Cookie session; CsrfGuard requires X-VC-Csrf on every POST.
 * Route ids (route-policy.json native): reports.create, reports.estimate, reports.list, reports.get, reports.cancel.
 *
 * Audit: create, get and cancel write their own row (resource = the VIN, detail = report id, modules, refresh flags, estimate)
 * and mark the request done so the global interceptor adds no second row; estimate is audited by the interceptor (the VIN is in
 * the body); list is not audited one by one (audit: none).
 */
@Controller('reports')
@Roles('superadmin', 'admin', 'expert')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly audit: AuditService,
  ) {}

  private async record(req: AuditReq, user: AuthUser, action: string, vin: string, detail: Record<string, unknown>): Promise<void> {
    const stored = await this.audit.record({
      rid: req.rid ?? null, actor: user.email, actorRole: user.role, action, resourceType: 'vin', resourceId: vin, outcome: 'ok', ip: req.ip ?? null, detail,
    });
    req.auditDone = true;
    // the audit rule: a VIN read whose audit row cannot be stored is not served (AUDIT_FAIL_CLOSED, default true)
    if (stored === false && this.audit.failClosed && req.method === 'GET') {
      throw apiError(500, 'internal_error', 'The request could not be completed.');
    }
  }

  @Post()
  async create(@Body() body: unknown, @CurrentUser() user: AuthUser, @Req() req: AuditReq, @Res() res: Response): Promise<void> {
    const out = await this.reports.create(user, body);
    await this.record(req, user, 'reports.create', out.req.vin, {
      report_id: out.body.id,
      reused: out.body.reused,
      modules: out.req.modules,
      refresh: out.req.params.refresh,
      estimated_cents: out.body.estimate_cents,
    });
    // 202 for a new run, 200 for an idempotent hit: written here (a passthrough response would be overwritten with 201)
    if (out.httpStatus === 202) res.setHeader('Location', String(out.body.status_url));
    res.status(out.httpStatus).json(out.body);
  }

  @Post('estimate')
  @HttpCode(200)
  estimate(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    return this.reports.estimate(user, body);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: { mine?: string; vin?: string; page?: string; size?: string }) {
    return this.reports.list(user, q ?? {});
  }

  @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() req: AuditReq) {
    const r = await this.reports.get(user, id);
    await this.record(req, user, 'reports.get', String(r.vin), { report_id: r.id });
    return r;
  }

  @Post(':id/cancel')
  @HttpCode(202)
  async cancel(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() req: AuditReq) {
    const r = await this.reports.cancel(user, id);
    await this.record(req, user, 'reports.cancel', r.vin, { report_id: r.id, status: r.status });
    return { id: r.id, status: r.status };
  }
}
