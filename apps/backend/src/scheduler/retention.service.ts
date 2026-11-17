import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

export interface RetentionTaskResult {
  task: string;
  /** rows deleted (or, in a dry run, rows that would be deleted); -1 when the task failed */
  rows: number;
  error?: string;
}

export interface RetentionPolicy {
  jobEventDays: number;
  runEventDays: number;
  finishedJobDays: number;
  pipelineRunDays: number;
  workerHeartbeatDays: number;
  discoveryNoopKeepDays: number;
  estimateCacheKeepDays: number;
}

/**
 * Retention pruning ("Retention", and docs/data-quality-report.md section 4). Run daily by the scheduler leader
 * (SchedulerService), by hand with `scheduler.cli.js retention [--dry-run]`.
 *
 *   ops.job_event                     30 days
 *   models.run_event                  30 days
 *   ops.job (finished, with events)   90 days    JOB_RETENTION_DAYS
 *   ops.pipeline_run (finished)       180 days
 *   ops.worker_heartbeat              7 days since last seen
 *   ops.audit_log                     2 years, only through ops.audit_log_prune() (the one door the append-only guard leaves)
 *   collection_runs, discovery scans  that found nothing: kept 7 days. EVERY other row is kept: the table is the audit trail of
 *                                     triggers, and a scan that created a candidate is the only record of that event.
 *   models.estimate_cache             rows that expired, and rows of a snapshot set that is neither serving nor previous after
 *                                     7 days (a promotion changes every key, so nothing stale is ever served; this frees the space)
 * NOT pruned: spend_events, ai_assessments (forever), scrape_jobs (the history of what was scraped).
 *
 * RETENTION_DRY_RUN=true counts instead of deleting. Every task runs on its own: one failing does not stop the others.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger('Retention');

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  policy(): RetentionPolicy {
    const n = (key: string, dflt: number): number => {
      const v = Number(this.config.get(key, dflt));
      return Number.isFinite(v) && v >= 1 ? Math.floor(v) : dflt;
    };
    return {
      jobEventDays: n('EVENT_RETENTION_DAYS', 30),
      runEventDays: n('EVENT_RETENTION_DAYS', 30),
      finishedJobDays: n('JOB_RETENTION_DAYS', 90),
      pipelineRunDays: n('PIPELINE_RUN_RETENTION_DAYS', 180),
      workerHeartbeatDays: n('HEARTBEAT_RETENTION_DAYS', 7),
      discoveryNoopKeepDays: n('DISCOVERY_NOOP_KEEP_DAYS', 7),
      estimateCacheKeepDays: n('ESTIMATE_CACHE_KEEP_DAYS', 7),
    };
  }

  /**
   * The statements. Each is `WITH d AS (DELETE ... RETURNING 1) SELECT count(*)` so the count comes back as an ordinary row
   * whatever the driver does with DELETE results, and a dry run swaps the DELETE for a SELECT of the same WHERE.
   */
  tasks(p: RetentionPolicy): Array<{ task: string; table: string; where: string; params: unknown[] }> {
    return [
      { task: 'ops.job_event', table: 'ops.job_event', where: `at < now() - make_interval(days => $1)`, params: [p.jobEventDays] },
      { task: 'models.run_event', table: 'models.run_event', where: `at < now() - make_interval(days => $1)`, params: [p.runEventDays] },
      {
        task: 'ops.job.finished', table: 'ops.job',
        where: `status IN ('succeeded', 'failed', 'cancelled') AND finished_at < now() - make_interval(days => $1)`,
        params: [p.finishedJobDays],
      },
      {
        task: 'ops.pipeline_run.finished', table: 'ops.pipeline_run',
        where: `status <> 'running' AND created_at < now() - make_interval(days => $1)`, params: [p.pipelineRunDays],
      },
      { task: 'ops.worker_heartbeat', table: 'ops.worker_heartbeat', where: `last_seen_at < now() - make_interval(days => $1)`, params: [p.workerHeartbeatDays] },
      {
        task: 'collection_runs.discovery_noop', table: 'public.collection_runs',
        where: `source = 'discovery_scan' AND status = 'success' AND details ->> 'created' = '0' AND started_at < now() - make_interval(days => $1)`,
        params: [p.discoveryNoopKeepDays],
      },
      {
        task: 'models.estimate_cache', table: 'models.estimate_cache',
        where: `(expires_at IS NOT NULL AND expires_at < now())
                OR (created_at < now() - make_interval(days => $1)
                    AND snapshot_set_id NOT IN (SELECT snapshot_set_id FROM models.pointer))`,
        params: [p.estimateCacheKeepDays],
      },
    ];
  }

  /** Run every task. `dryRun` counts only. */
  async run(opts: { dryRun?: boolean } = {}): Promise<RetentionTaskResult[]> {
    const dry = opts.dryRun ?? this.config.get<string>('RETENTION_DRY_RUN', 'false') === 'true';
    const p = this.policy();
    const out: RetentionTaskResult[] = [];
    for (const t of this.tasks(p)) {
      try {
        const sql = dry
          ? `SELECT count(*)::int AS n FROM ${t.table} WHERE ${t.where}`
          : `WITH d AS (DELETE FROM ${t.table} WHERE ${t.where} RETURNING 1) SELECT count(*)::int AS n FROM d`;
        const rows: Array<{ n: number }> = await this.dataSource.query(sql, t.params);
        out.push({ task: t.task, rows: Number(rows[0]?.n ?? 0) });
      } catch (e) {
        out.push({ task: t.task, rows: -1, error: (e as Error).message.slice(0, 300) });
      }
    }
    try {
      // the audit log keeps two years and can only be pruned through this function (a dry run reads the same condition)
      const sql = dry
        ? `SELECT count(*)::text AS n FROM ops.audit_log WHERE at < now() - interval '2 years'`
        : 'SELECT ops.audit_log_prune()::text AS n';
      const rows: Array<{ n: string }> = await this.dataSource.query(sql);
      out.push({ task: 'ops.audit_log', rows: Number(rows[0]?.n ?? 0) });
    } catch (e) {
      out.push({ task: 'ops.audit_log', rows: -1, error: (e as Error).message.slice(0, 300) });
    }
    const failed = out.filter((r) => r.rows < 0);
    const deleted = out.reduce((a, r) => a + Math.max(0, r.rows), 0);
    this.logger.log(`retention ${dry ? '(dry run) would remove' : 'removed'} ${deleted} row(s): ${out.map((r) => `${r.task}=${r.rows}`).join(' ')}`);
    for (const f of failed) this.logger.error(`retention task ${f.task} failed: ${f.error}`);
    return out;
  }
}
