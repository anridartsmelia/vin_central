import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/decorators';
import { OpsService } from './ops.service';

/** GET /api/ops/overview: the Ops screen's data, read from Postgres (route-policy: ops.overview, admin and above). */
@Controller('ops')
export class OpsController {
  constructor(private readonly ops: OpsService) {}

  /**
   * Queue depth and oldest waiting job per queue, worker heartbeats, the serving snapshot set and how old its data is, the
   * newest backup, the state of each nightly step, audit counters, and a list of things to look at (`attention`).
   * It never asks the Python app for data: only whether it is ready, so the page works while Python is down.
   */
  @Roles('admin', 'superadmin')
  @Get('overview')
  async overview(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.ops.snapshot();
  }
}
