import { Inject, Logger, MiddlewareConsumer, Module, NestModule, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { OpsModule } from '../ops/ops.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { JsonLogger } from './json-logger';
import { MetricsService } from './metrics.service';
import { metricsHandler, MetricsRouteOptions } from './metrics.route';
import { LogSink, REQUEST_LOG_SINK, requestLogMiddleware, stdoutSink } from './request-log.middleware';

/**
 * Health, metrics and request logging. Self-registering: the integrator adds ONE import to app.module.ts,
 *
 *     import { HealthModule } from './health/health.module';     // and HealthModule in imports: [ ... ]
 *
 * and removes the old `HealthController` import and its `controllers: [HealthController]` entry (this module owns that path now).
 * Needs OpsModule (imported here) and the DataSource. No new npm dependency.
 *
 *   GET /api/health/live      public     {status}
 *   GET /api/health/ready     public     {status} (+ db, migrations, models for loopback or admin: ready-detail.ts); 503 when the database or the migrations are not fine
 *   GET /api/health/platform  admin up   the detail (database, migrations and contracts, models, queues, workers, snapshot, backup, nightly)
 *   GET /metrics              service port only (METRICS_TOKEN or no proxy headers), Prometheus text
 *   one JSON line per request on stdout (REQUEST_LOG=false turns it off); LOG_FORMAT=json makes Nest's own log lines JSON too.
 */
@Module({
  imports: [OpsModule],
  controllers: [HealthController],
  providers: [HealthService, MetricsService, { provide: REQUEST_LOG_SINK, useValue: stdoutSink }],
  exports: [HealthService, MetricsService],
})
export class HealthModule implements NestModule, OnModuleInit {
  private readonly logger = new Logger('Health');
  private readonly metricsOpts: MetricsRouteOptions;

  constructor(
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
    private readonly adapterHost: HttpAdapterHost,
    @Inject(REQUEST_LOG_SINK) private readonly sink: LogSink,
  ) {
    const flag = (k: string, dflt: boolean): boolean => {
      const v = (config.get<string>(k) ?? '').trim().toLowerCase();
      return v === '' ? dflt : v !== 'false';
    };
    this.metricsOpts = {
      enabled: flag('METRICS_ENABLED', true),
      token: (config.get<string>('METRICS_TOKEN') ?? '').trim() || null,
      allowForwarded: (config.get<string>('METRICS_ALLOW_FORWARDED') ?? '').trim().toLowerCase() === 'true',
    };
    if ((config.get<string>('LOG_FORMAT') ?? '').trim().toLowerCase() === 'json') Logger.overrideLogger(new JsonLogger());
  }

  configure(consumer: MiddlewareConsumer): void {
    const enabled = (this.config.get<string>('REQUEST_LOG') ?? '').trim().toLowerCase() !== 'false';
    consumer.apply(requestLogMiddleware({ enabled, sink: this.sink, metrics: this.metrics })).forRoutes('*');
  }

  /**
   * /metrics sits outside the /api prefix, on the same port. It is registered on the express instance directly (no guard, no
   * prefix, no error filter: a scraper has no session), at module init, which is after the routes and before Nest's 404 handler.
   */
  onModuleInit(): void {
    const server = this.adapterHost.httpAdapter?.getInstance?.();
    if (!server || typeof server.get !== 'function') {
      this.logger.warn('no express instance: /metrics is not registered');
      return;
    }
    server.get('/metrics', metricsHandler(this.metrics, this.metricsOpts));
  }
}
