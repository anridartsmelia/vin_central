import { Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthUser, CurrentUser, Roles } from '../auth/decorators';
import { getRequestId, RidRequest } from '../common/request-id';
import { JobsApiService } from './jobs-api.service';

/**
 * The job status API (docs/contracts/jobs-202.md section 5). The browser polls `GET /api/jobs/{id}` after a 202 or after
 * starting a collect; it is answered by Nest from the database, so it keeps working while Python restarts.
 *
 * Access (route-policy.json jobs.*): the list and cancel are admin and above; one job is readable by admin and above or by the
 * user who requested it; a shared price.* job also by a user the gateway handed it to or who has an audited read of its VIN
 * (JobsApiService.mayReadShared). Anyone else gets 404 job_not_found (audited for a price.* job).
 */
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsApiService) {}

  /** GET /api/jobs?status=&kind=&queue=&limit= (admin and above) */
  @Get()
  @Roles('admin', 'superadmin')
  list(
    @Query() query: { status?: string; kind?: string; queue?: string; limit?: string },
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.jobs.list(query ?? {}, user, getRequestId(req as RidRequest));
  }

  /** GET /api/jobs/:id  (j<n> for a platform job, s<n> for a scrape job) */
  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.jobs.get(id, user, getRequestId(req as RidRequest));
  }

  /** POST /api/jobs/:id/cancel (admin and above) */
  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('admin', 'superadmin')
  cancel(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.jobs.cancel(id, user, getRequestId(req as RidRequest));
  }
}
