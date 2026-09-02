import {
  Body,
  Controller,
  forwardRef,
  Get,
  Headers,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WorkerJobsService, WorkerSchedule } from './worker-jobs.service';
import { ScrapeSource } from '../entities/scrape-job.entity';
import { AuthUser, CurrentUser, Public, Roles } from '../auth/decorators';
import { IngestService } from './ingest.service';
import { MyautoService } from '../myauto/myauto.service';

/** User-facing job control (JWT auth via the global guard). */
@Controller('workers')
export class WorkerJobsController {
  constructor(private readonly jobs: WorkerJobsService) {}

  /** POST /api/workers/jobs — manual trigger. Body: { source, args? } */
  @Post('jobs')
  enqueue(
    @Body() body: { source: ScrapeSource; args?: Record<string, unknown> },
    @CurrentUser() user: AuthUser,
  ) {
    return this.jobs.enqueue(body.source, body.args ?? {}, 'manual', user?.email);
  }

  @Get('jobs')
  list(@Query('limit') limit = '50') {
    return this.jobs.list(Math.min(Number(limit) || 50, 200));
  }

  @Post('jobs/:id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.cancel(id);
  }

  @Get('stats')
  stats() {
    return this.jobs.stats();
  }

  @Get('schedules')
  schedules() {
    return this.jobs.getSchedules();
  }

  /** PATCH /api/workers/schedules/:source — admin sets interval/enabled. */
  @Patch('schedules/:source')
  @Roles('superadmin', 'admin')
  setSchedule(@Param('source') source: string, @Body() body: Partial<WorkerSchedule>) {
    return this.jobs.setSchedule(source, body);
  }
}

/**
 * Worker-facing endpoints. Marked @Public to bypass JWT, but guarded by a
 * shared WORKER_TOKEN — only worker pods carrying the token may call these.
 */
@Controller('worker-api')
export class WorkerApiController {
  private readonly token: string;

  constructor(
    private readonly jobs: WorkerJobsService,
    private readonly ingest: IngestService,
    @Inject(forwardRef(() => MyautoService))
    private readonly myauto: MyautoService,
    config: ConfigService,
  ) {
    this.token = config.get<string>('WORKER_TOKEN', '');
  }

  private check(header?: string) {
    if (!this.token || header !== this.token) {
      throw new UnauthorizedException('Invalid worker token.');
    }
  }

  /**
   * POST /api/worker-api/enqueue — manual trigger from the worker CLI
   * (`vinworker trigger <source>`). Same coalescing as the JWT route:
   * one live job per source.
   */
  @Public()
  @Post('enqueue')
  enqueue(
    @Headers('x-worker-token') tok: string,
    @Body() body: { source: ScrapeSource; args?: Record<string, unknown>; requestedBy?: string },
  ) {
    this.check(tok);
    return this.jobs.enqueue(body.source, body.args ?? {}, 'manual', body.requestedBy ?? 'worker-cli');
  }

  /** GET /api/worker-api/jobs — recent jobs, for the worker CLI (`vinworker jobs`). */
  @Public()
  @Get('jobs')
  list(@Headers('x-worker-token') tok: string, @Query('limit') limit = '20') {
    this.check(tok);
    return this.jobs.list(Math.min(Number(limit) || 20, 200));
  }

  /**
   * GET /api/worker-api/known/myauto — car ids already in the DB, so the
   * myauto scraper can walk newest-first and stop at the first known page.
   * Kept out of job args (it can be 100k+ ids; args ride along every jobs list).
   */
  @Public()
  @Get('known/myauto')
  async knownMyauto(@Headers('x-worker-token') tok: string) {
    this.check(tok);
    return { knownIds: await this.myauto.knownIds() };
  }

  /** POST /api/worker-api/claim — atomically claim the oldest pending job. */
  @Public()
  @Post('claim')
  async claim(@Headers('x-worker-token') tok: string, @Body() body: { workerId: string }) {
    this.check(tok);
    const job = await this.jobs.claim(body.workerId || 'unknown');
    return job ?? { job: null };
  }

  @Public()
  @Post('jobs/:id/running')
  running(
    @Headers('x-worker-token') tok: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { workerId: string },
  ) {
    this.check(tok);
    return this.jobs.markRunning(id, body.workerId);
  }

  /** POST /api/worker-api/jobs/:id/complete — report result + trigger ingest. */
  @Public()
  @Post('jobs/:id/complete')
  async complete(
    @Headers('x-worker-token') tok: string,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      workerId: string;
      ok: boolean;
      message?: string;
      result?: Record<string, unknown>;
      /** Scraped payload for the backend to ingest (source-specific shape). */
      payload?: unknown;
      source?: string;
    },
  ) {
    this.check(tok);
    let ingestSummary: Record<string, unknown> | null = null;
    if (body.ok && body.payload && body.source) {
      ingestSummary = await this.ingest.ingest(body.source, body.payload);
    }
    return this.jobs.complete(
      id,
      body.workerId,
      body.ok,
      body.message ?? null,
      { ...(body.result ?? {}), ...(ingestSummary ? { ingest: ingestSummary } : {}) },
    );
  }
}
