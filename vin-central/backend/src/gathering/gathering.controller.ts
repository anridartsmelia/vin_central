import { Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { GatheringService } from './gathering.service';
import { JobQueueService } from './job-queue.service';
import { AuthUser, CurrentUser, Roles } from '../auth/decorators';
import { VIN_STATUSES, VIN_STATUS_LABEL } from './status';

@Controller()
export class GatheringController {
  constructor(
    private readonly gathering: GatheringService,
    private readonly queue: JobQueueService,
  ) {}

  /**
   * GET /api/gathering/status-vocabulary — the canonical enum (KIR-8).
   * Clients should render from this rather than hard-coding strings.
   */
  @Get('gathering/status-vocabulary')
  vocabulary() {
    return {
      statuses: VIN_STATUSES,
      labels: VIN_STATUS_LABEL,
    };
  }

  /** GET /api/gathering/queue — worker pool depth. */
  @Get('gathering/queue')
  queueStats() {
    return this.queue.stats();
  }

  /** GET /api/vehicles/:vin/status — live per-VIN gathering status. */
  @Get('vehicles/:vin/status')
  status(@Param('vin') vin: string) {
    return this.gathering.statusFor(vin.trim().toUpperCase());
  }

  /** GET /api/my/lookups — this user's own VIN history with live status (KIR-9). */
  @Get('my/lookups')
  myLookups(@CurrentUser() user: AuthUser, @Query('limit') limit = '50') {
    return this.gathering.myLookups(user.id, Number(limit) || 50);
  }

  /** GET /api/gathering/dead-letters — jobs that exhausted their retries. */
  @Get('gathering/dead-letters')
  @Roles('superadmin', 'admin')
  deadLetters(@Query('limit') limit = '50') {
    return this.gathering.deadLetters(Number(limit) || 50);
  }

  /** POST /api/gathering/dead-letters/:id/retry — requeue a failed source. */
  @Post('gathering/dead-letters/:id/retry')
  @Roles('superadmin', 'admin')
  retry(@Param('id', ParseIntPipe) id: number) {
    return this.gathering.retryDeadLetter(id);
  }
}
