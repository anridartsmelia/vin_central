import {
  Body,
  ConflictException,
  Controller,
  forwardRef,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { WorkerJobsService, WorkerSchedule } from './worker-jobs.service';
import { ScrapeSource } from '../entities/scrape-job.entity';
import { AuthUser, CurrentUser, Roles, ServiceClient } from '../auth/decorators';
import { ServiceAuth } from '../auth/service-token.guard';
import type { ServiceClientInfo } from '../auth/service-token.service';
import { apiError } from '../common/api-error';
import { IngestService } from './ingest.service';
import { MyautoService } from '../myauto/myauto.service';
import { effectiveCapabilities, parseLeaseToken, SCRAPE_QUEUE } from './scrape-queue';

/**
 * The old shared-token comparison now lives with the rest of the service-token
 * code (auth/service-token.service.ts); re-exported so existing imports keep
 * working.
 */
export { workerTokenMatches } from '../auth/service-token.service';

/**
 * User-facing job control (JWT auth via the global guard). Admin and above for every route here
 * (docs/contracts/access-matrix.md workers.*): an expert enqueues, lists and cancels no worker job.
 */
@Controller('workers')
@Roles('superadmin', 'admin')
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
 * Worker-facing endpoints. Not for browsers: the global JWT guard steps aside
 * (ServiceAuth marks the routes public) and ServiceTokenGuard requires a
 * scoped, hashed service token (X-Service-Token, ops.service_client) carrying
 * `worker:claim`. The old shared X-Worker-Token works only while
 * WORKER_TOKEN_LEGACY=true. The calling client (class, granted capabilities
 * and queues) is on the request: inject it with @ServiceClient().
 */
@Controller('worker-api')
export class WorkerApiController {
  constructor(
    private readonly jobs: WorkerJobsService,
    private readonly ingest: IngestService,
    @Inject(forwardRef(() => MyautoService))
    private readonly myauto: MyautoService,
  ) {}

  /**
   * POST /api/worker-api/enqueue — manual trigger from the worker CLI
   * (`vinworker trigger <source>`). Same coalescing as the JWT route:
   * one live job per source.
   */
  @ServiceAuth('worker:claim')
  @Post('enqueue')
  enqueue(
    @Body() body: { source: ScrapeSource; args?: Record<string, unknown>; requestedBy?: string },
  ) {
    return this.jobs.enqueue(body.source, body.args ?? {}, 'manual', body.requestedBy ?? 'worker-cli');
  }

  /** GET /api/worker-api/jobs — recent jobs, for the worker CLI (`vinworker jobs`). */
  @ServiceAuth('worker:claim')
  @Get('jobs')
  list(@Query('limit') limit = '20') {
    return this.jobs.list(Math.min(Number(limit) || 20, 200));
  }

  /**
   * GET /api/worker-api/known/myauto — car ids already in the DB, so the
   * myauto scraper can walk newest-first and stop at the first known page.
   * Kept out of job args (it can be 100k+ ids; args ride along every jobs list).
   */
  @ServiceAuth('worker:claim')
  @Get('known/myauto')
  async knownMyauto() {
    return { knownIds: await this.myauto.knownIds() };
  }

  /**
   * POST /api/worker-api/claim — atomically claim the oldest pending job THIS worker may do, and lease it.
   *
   * Body: { workerId, capabilities?: string[], leaseSeconds?: number, queue?: 'scrape' } (apps/scrapers/vinworker/CAPABILITIES.md).
   * The job needs every capability listed on it (AutoHelperBot: scrape.autohelperbot and office-vpn). What counts as the
   * worker's capabilities is what it advertises CUT DOWN to what its service token class may advertise, so a token that
   * was not granted office-vpn can never receive an AutoHelperBot job. An empty answer is { job: null } and also records
   * the worker as alive.
   */
  @ServiceAuth('worker:claim')
  @Post('claim')
  async claim(
    @Body() body: { workerId?: string; capabilities?: unknown; leaseSeconds?: unknown; queue?: unknown },
    @ServiceClient() client: ServiceClientInfo,
  ) {
    const workerId = cleanWorkerId(body?.workerId);
    const queue = typeof body?.queue === 'string' && QUEUE_RE.test(body.queue) ? body.queue : SCRAPE_QUEUE;
    if (!client.legacy && client.queues.length && !client.queues.includes(queue)) {
      throw apiError(403, 'service_scope', `This service token may not claim from the ${queue} queue.`, { params: { queue } });
    }
    const { effective, dropped } = effectiveCapabilities(body?.capabilities, client);
    if (dropped.length) this.warnDropped(client.name, workerId, dropped);
    const job = await this.jobs.claim(workerId, effective, body?.leaseSeconds, queue);
    return job ?? { job: null };
  }

  /** POST /api/worker-api/jobs/:id/running — claimed -> running. 409 when the lease is no longer the caller's. */
  @ServiceAuth('worker:claim')
  @Post('jobs/:id/running')
  async running(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { workerId?: string; leaseToken?: unknown },
  ) {
    const token = tokenOf(body?.leaseToken);
    const job = await this.jobs.markRunning(id, cleanWorkerId(body?.workerId), token);
    if (!job) throw token ? leaseLost() : new NotFoundException(`Job #${id} not found for this worker.`);
    return job;
  }

  /**
   * POST /api/worker-api/jobs/:id/heartbeat — { workerId, leaseToken, extendSeconds?, progress? } -> { ok, cancelRequested, leaseExpiresAt }.
   * 409 when the lease is lost. A cancel request is NOT a lost lease: 200 with cancelRequested true (and ok false).
   */
  @ServiceAuth('worker:claim')
  @Post('jobs/:id/heartbeat')
  @HttpCode(200)
  async heartbeat(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { workerId?: string; leaseToken?: unknown; extendSeconds?: unknown; progress?: unknown },
  ) {
    const token = tokenOf(body?.leaseToken);
    if (!token) throw apiError(400, 'bad_request', 'A heartbeat needs the leaseToken of the claim.');
    const r = await this.jobs.heartbeat(id, cleanWorkerId(body?.workerId), token, body?.extendSeconds);
    if (!r.held) throw leaseLost();
    return { ok: !r.cancelRequested, cancelRequested: r.cancelRequested, leaseExpiresAt: r.leaseExpiresAt };
  }

  /** POST /api/worker-api/jobs/:id/release — { workerId, leaseToken?, reason } -> { ok: true }; the job is pending again and no attempt is lost. */
  @ServiceAuth('worker:claim')
  @Post('jobs/:id/release')
  @HttpCode(200)
  async release(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { workerId?: string; leaseToken?: unknown; reason?: unknown },
  ) {
    const token = tokenOf(body?.leaseToken);
    const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 300) : undefined;
    const released = await this.jobs.release(id, cleanWorkerId(body?.workerId), token, reason);
    if (!released) throw leaseLost();
    return { ok: true };
  }

  /**
   * POST /api/worker-api/jobs/:id/complete — report result + trigger ingest.
   * The one route with a 50 MB body limit (common/body-limits.ts); every
   * other route is capped at 1 MB.
   *
   * The lease is checked BEFORE the payload is ingested: a worker that lost its job (it was requeued after a
   * network break, or cancelled) gets 409 and writes nothing, because another worker may be about to write the same data.
   */
  @ServiceAuth('worker:claim')
  @Post('jobs/:id/complete')
  async complete(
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
      /** The lease of the claim; absent for a worker that predates leases. */
      leaseToken?: unknown;
    },
  ) {
    const workerId = cleanWorkerId(body?.workerId);
    const token = tokenOf(body?.leaseToken);
    if (!(await this.jobs.holdsLease(id, workerId, token))) {
      throw token ? leaseLost() : new NotFoundException(`Job #${id} not found for this worker.`);
    }
    let ingestSummary: Record<string, unknown> | null = null;
    if (body.ok && body.payload && body.source) {
      ingestSummary = await this.ingest.ingest(body.source, body.payload);
    }
    const done = await this.jobs.complete(
      id,
      workerId,
      token,
      Boolean(body.ok),
      body.message ?? null,
      { ...(body.result ?? {}), ...(ingestSummary ? { ingest: ingestSummary } : {}) },
    );
    if (!done) throw token ? leaseLost() : new NotFoundException(`Job #${id} not found for this worker.`);
    return done;
  }

  private readonly logger = new Logger(WorkerApiController.name);
  private readonly warnedDrops = new Map<string, number>();
  /** One line per (class, worker, set) every 10 minutes: a misconfigured worker should be visible, not a flood. */
  private warnDropped(client: string, workerId: string, dropped: string[]): void {
    const key = `${client}|${workerId}|${dropped.join(',')}`;
    const now = Date.now();
    if ((this.warnedDrops.get(key) ?? 0) > now - 600_000) return;
    this.warnedDrops.set(key, now);
    if (this.warnedDrops.size > 200) this.warnedDrops.clear();
    this.logger.warn(`worker ${workerId} (token class ${client}) advertised capabilities its token is not granted, ignored: ${dropped.join(', ')}`);
  }
}

const QUEUE_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;

function cleanWorkerId(raw: unknown): string {
  return typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 190) : 'unknown';
}

/** The token of a claim as sent, or null. A value that is present but not a UUID is a bad request, not "no token". */
function tokenOf(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const t = parseLeaseToken(raw);
  if (!t) throw apiError(400, 'bad_request', 'leaseToken is not valid.');
  return t;
}

/**
 * 409: the job is no longer this worker's (requeued after the lease ran out, finished, cancelled, or released). The closed
 * set of error codes has no lease code, so the body carries the status 409 and params.reason = 'lease_lost'; the scraper
 * treats any 409 as "lease lost".
 */
function leaseLost(): HttpException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message: 'The lease on this job is not held by this worker any more (it was requeued, finished, cancelled or released).',
    params: { reason: 'lease_lost' },
  });
}
