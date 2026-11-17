import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public, Roles } from '../auth/decorators';
import { HealthService } from './health.service';
import { OptionalJwtGuard, seesReadyDetail } from './ready-detail';

/**
 * /api/health/live, /api/health/ready (public, for probes) and /api/health/platform (admin and above).
 * This replaces the original two-route controller of the same path; the answers of live and ready keep their old fields.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** Liveness: the process is up. Touches nothing. */
  @Public()
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /**
   * Readiness: booleans only, no counts and no ages (anyone can call it). 200 when this instance can serve (database up, migrations
   * current) and 503 otherwise; the models service decides the status only when HEALTH_READY_REQUIRES_MODELS=true (HealthService).
   * The body keeps `status` and `db` of the old route and adds `migrations` and `models`. Since 2026-10-21 the component booleans
   * (`db`, `migrations`, `models`) go only to a direct loopback caller or a signed-in admin; anyone else gets `{status}` with the
   * same HTTP status (ready-detail.ts).
   */
  @Public()
  @UseGuards(OptionalJwtGuard)
  @Get('ready')
  async ready(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const r = await this.health.ready();
    res.status(r.httpStatus);
    return seesReadyDetail(req) ? r.body : { status: r.body.status };
  }

  /** The detail: database, migrations and contracts, models, queues, workers, serving snapshot age, backup age, nightly steps. */
  @Roles('admin', 'superadmin')
  @Get('platform')
  async platform(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.health.platform();
  }
}
