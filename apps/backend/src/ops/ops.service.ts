import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { promises as fs } from 'fs';
import * as path from 'path';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { isDbUnavailable } from '../common/exception.filter';
import { ModelsProbeService, ModelsStatus } from './models-probe.service';

export type Severity = 'warn' | 'critical';

export interface Attention {
  severity: Severity;
  code: string;
  message: string;
}

export interface QueueRow {
  queue: string;
  queued: number;
  scheduled: number;
  running: number;
  failed_24h: number;
  succeeded_24h: number;
  oldest_pending_s: number | null;
  longest_running_s: number | null;
  workers_alive: number;
}

export interface WorkerRow {
  worker: string;
  role: string | null;
  host: string | null;
  queues: string[];
  capabilities: string[];
  version: string | null;
  current_job_id: string | null;
  started_at: string;
  last_seen_at: string;
  age_s: number;
  state: 'alive' | 'stale' | 'gone';
}

export interface PointerRow {
  name: string;
  snapshot_set_id: number;
  status: string;
  promoted_at: string | null;
  promoted_age_s: number | null;
  warehouse_date: string | null;
  central_date: string | null;
  derived_date: string | null;
  /** The oldest of the three data dates: how old the numbers behind this set are. */
  data_date: string | null;
  data_age_days: number | null;
}

export interface BackupInfo {
  configured: boolean;
  reason?: string;
  last_at?: string;
  age_s?: number;
  file?: string;
  bytes?: number;
}

export interface NightlyStep {
  kind: string;
  state: 'succeeded' | 'failed' | 'running' | 'queued' | 'cancelled' | 'never_run';
  run_id?: number;
  started_at?: string;
  finished_at?: string | null;
  age_s?: number;
  duration_s?: number;
  snapshot_set_id?: number | null;
  stale: boolean;
}

/**
 * The estimate workers as the API sees them (models.run kind estimate.worker, refreshed every 15 s): how many are alive, how many hold the champion fits of the serving
 * set, and why the others do not. Without a worker that is ready no per-car price can be made; before this section the overview showed that only as a queue backlog.
 */
export interface EstimateWorkers {
  alive: number;
  ready: number;
  /** reason -> count, for the workers that are not ready (pointer_mismatch, load_failed, fits_missing, pointer_moved, ...). */
  not_ready: Record<string, number>;
}

export interface Section<T> {
  ok: boolean;
  /** Only when ok is false: the query failed for a reason other than the database being down (the details are in the log). */
  error?: string;
  value: T | null;
}

export interface OpsSnapshot {
  generated_at: string;
  database: { ok: boolean; latency_ms: number };
  queues: Section<QueueRow[]>;
  workers: Section<WorkerRow[]>;
  /** Optional so that a snapshot built without it (a test, an older cache entry) is still valid. */
  estimate?: Section<EstimateWorkers>;
  models: ModelsStatus;
  serving: Section<{ serving: PointerRow | null; previous: PointerRow | null }>;
  backup: BackupInfo;
  nightly: Section<{ max_age_h: number; steps: NightlyStep[]; recent_runs: Array<Record<string, unknown>> }>;
  audit: Section<{ rows_24h: number; last_at: string | null; written_by_this_process: number; failed_by_this_process: number }>;
  attention: Attention[];
}

/** The nightly chain of the plan (section 6, batch worker): run kinds recorded in models.run. The names are the ones the nightly pipeline writes. */
export const DEFAULT_NIGHTLY_KINDS = ['freeze.warehouse', 'freeze.central', 'derive.chain', 'vinprice.warm', 'dealers.nightly', 'freshness.gate', 'registry.promote'];

interface Thresholds {
  pendingWarnS: number;
  heartbeatAliveS: number;
  backupMaxAgeH: number;
  snapshotMaxAgeDays: number;
  nightlyMaxAgeH: number;
  /** OPS_ESTIMATE_WORKERS_REQUIRED (default true): a deployment that runs no estimate worker on purpose says false and gets no alarm for it. */
  estimateRequired: boolean;
}

function num(v: string | undefined, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

/**
 * Everything the Ops screen and the platform health check need, read DIRECTLY from Postgres (ops.v_jobs, ops.worker_heartbeat,
 * models.pointer, models.run, ops.audit_log) and from the backup directory, so it keeps answering while the Python app is down
 * or restarting (plan section 4g). The one thing that asks Python is the models readiness, with a short timeout, and its answer is
 * a field, never a failure of this service.
 *
 * One snapshot is shared for OPS_CACHE_MS (default 5 s): an admin screen that polls, a metrics scrape and the platform health
 * check together cost one set of queries.
 */
@Injectable()
export class OpsService {
  private readonly logger = new Logger('Ops');
  private readonly th: Thresholds;
  private readonly cacheMs: number;
  private readonly nightlyKinds: string[];
  private readonly backupDir: string | null;
  private cache: { at: number; value: OpsSnapshot } | null = null;
  private inflight: Promise<OpsSnapshot> | null = null;
  private backupCache: { at: number; value: BackupInfo } | null = null;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    config: ConfigService,
    private readonly models: ModelsProbeService,
    /** AuditModule is global; without it (a test, a trimmed app) the process counters read 0. */
    @Optional() private readonly audit?: AuditService,
  ) {
    this.th = {
      pendingWarnS: num(config.get<string>('OPS_PENDING_WARN_S'), 900),
      heartbeatAliveS: num(config.get<string>('OPS_HEARTBEAT_ALIVE_S'), 180),
      backupMaxAgeH: num(config.get<string>('OPS_BACKUP_MAX_AGE_H'), 36),
      snapshotMaxAgeDays: num(config.get<string>('OPS_SNAPSHOT_MAX_AGE_DAYS'), 3),
      nightlyMaxAgeH: num(config.get<string>('OPS_NIGHTLY_MAX_AGE_H'), 36),
      estimateRequired: (config.get<string>('OPS_ESTIMATE_WORKERS_REQUIRED') ?? 'true').trim().toLowerCase() !== 'false',
    };
    this.cacheMs = Math.max(0, Number(config.get<string>('OPS_CACHE_MS', '5000')) || 0);
    const kinds = (config.get<string>('OPS_NIGHTLY_KINDS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    this.nightlyKinds = kinds.length ? kinds : DEFAULT_NIGHTLY_KINDS;
    const bd = (config.get<string>('BACKUP_DIR') ?? '').trim();
    this.backupDir = bd ? bd : null;
  }

  get thresholds(): Readonly<Thresholds> {
    return this.th;
  }

  /** The current picture. Throws (503 db_unavailable through the exception filter) when the database cannot be reached. */
  async snapshot(force = false): Promise<OpsSnapshot> {
    const now = Date.now();
    if (!force && this.cache && now - this.cache.at < this.cacheMs) return this.cache.value;
    if (!this.inflight) {
      this.inflight = this.build().finally(() => {
        this.inflight = null;
      });
    }
    const value = await this.inflight;
    this.cache = { at: Date.now(), value };
    return value;
  }

  private async section<T>(name: string, fn: () => Promise<T>): Promise<Section<T>> {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      if (isDbUnavailable(e)) throw e;
      this.logger.error(`overview section "${name}" failed: ${(e as Error).message}`);
      return { ok: false, error: 'query_failed', value: null };
    }
  }

  private async build(): Promise<OpsSnapshot> {
    const t0 = Date.now();
    await this.db.query('SELECT 1');
    const database = { ok: true, latency_ms: Date.now() - t0 };

    const [workers, estimate, serving, nightly, audit, models, backup] = await Promise.all([
      this.section('workers', () => this.loadWorkers()),
      this.section('estimate', () => this.loadEstimate()),
      this.section('serving', () => this.loadPointers()),
      this.section('nightly', () => this.loadNightly()),
      this.section('audit', () => this.loadAudit()),
      this.models.status(),
      this.loadBackup(),
    ]);
    const queues = await this.section('queues', () => this.loadQueues(workers.value ?? []));

    const snap: OpsSnapshot = { generated_at: new Date().toISOString(), database, queues, workers, estimate, models, serving, backup, nightly, audit, attention: [] };
    snap.attention = this.attention(snap);
    return snap;
  }

  private async loadQueues(workers: WorkerRow[]): Promise<QueueRow[]> {
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT queue,
              count(*) FILTER (WHERE status = 'queued' AND run_after <= now())::int AS queued,
              count(*) FILTER (WHERE status = 'queued' AND run_after >  now())::int AS scheduled,
              count(*) FILTER (WHERE status = 'running')::int AS running,
              count(*) FILTER (WHERE status = 'failed'    AND finished_at > now() - interval '24 hours')::int AS failed_24h,
              count(*) FILTER (WHERE status = 'succeeded' AND finished_at > now() - interval '24 hours')::int AS succeeded_24h,
              GREATEST(0, EXTRACT(EPOCH FROM now() - min(GREATEST(created_at, run_after)) FILTER (WHERE status = 'queued' AND run_after <= now())))::float8 AS oldest_pending_s,
              GREATEST(0, EXTRACT(EPOCH FROM now() - min(started_at) FILTER (WHERE status = 'running')))::float8 AS longest_running_s
         FROM ops.v_jobs
        WHERE status IN ('queued', 'running') OR finished_at > now() - interval '24 hours'
        GROUP BY queue
        ORDER BY queue`,
    );
    return rows.map((r) => ({
      queue: String(r.queue),
      queued: Number(r.queued),
      scheduled: Number(r.scheduled),
      running: Number(r.running),
      failed_24h: Number(r.failed_24h),
      succeeded_24h: Number(r.succeeded_24h),
      oldest_pending_s: r.oldest_pending_s === null ? null : Math.round(Number(r.oldest_pending_s)),
      longest_running_s: r.longest_running_s === null ? null : Math.round(Number(r.longest_running_s)),
      workers_alive: workers.filter((w) => w.state === 'alive' && w.queues.includes(String(r.queue))).length,
    }));
  }

  private async loadWorkers(): Promise<WorkerRow[]> {
    // `info` (free JSON written by a worker) is not selected: the overview shows who is alive and what it holds, nothing else.
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT worker, role, host, queues, capabilities, version, current_job_id, started_at, last_seen_at,
              EXTRACT(EPOCH FROM now() - last_seen_at)::float8 AS age_s
         FROM ops.worker_heartbeat
        WHERE last_seen_at > now() - interval '7 days'
        ORDER BY last_seen_at DESC
        LIMIT 200`,
    );
    return rows.map((r) => {
      const age = Math.max(0, Math.round(Number(r.age_s)));
      return {
        worker: String(r.worker),
        role: (r.role as string | null) ?? null,
        host: (r.host as string | null) ?? null,
        queues: (r.queues as string[]) ?? [],
        capabilities: (r.capabilities as string[]) ?? [],
        version: (r.version as string | null) ?? null,
        current_job_id: r.current_job_id === null || r.current_job_id === undefined ? null : String(r.current_job_id),
        started_at: new Date(r.started_at as string).toISOString(),
        last_seen_at: new Date(r.last_seen_at as string).toISOString(),
        age_s: age,
        state: age <= this.th.heartbeatAliveS ? 'alive' : age <= 86400 ? 'stale' : 'gone',
      };
    });
  }

  private async loadEstimate(): Promise<EstimateWorkers> {
    // A worker row is believed for 60 s (the API's own rule, compute/store.py WORKER_FRESH_S). `summary` holds only the worker's own state words.
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT summary->>'fits_ready' AS fits_ready, summary->>'reason' AS reason
         FROM models.run
        WHERE kind = 'estimate.worker' AND status = 'running' AND updated_at > now() - interval '60 seconds'`,
    );
    const out: EstimateWorkers = { alive: rows.length, ready: 0, not_ready: {} };
    for (const r of rows) {
      if (r.fits_ready === 'true') out.ready++;
      else {
        const why = typeof r.reason === 'string' && /^[a-z_]{1,40}$/.test(r.reason) ? r.reason : 'unknown';
        out.not_ready[why] = (out.not_ready[why] ?? 0) + 1;
      }
    }
    return out;
  }

  private async loadPointers(): Promise<{ serving: PointerRow | null; previous: PointerRow | null }> {
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT p.name, p.snapshot_set_id, s.status, s.promoted_at,
              EXTRACT(EPOCH FROM now() - s.promoted_at)::float8 AS promoted_age_s,
              w.data_date::text AS warehouse_date, c.data_date::text AS central_date, d.data_date::text AS derived_date,
              LEAST(w.data_date, c.data_date, d.data_date)::text AS data_date,
              (CURRENT_DATE - LEAST(w.data_date, c.data_date, d.data_date))::int AS data_age_days
         FROM models.pointer p
         JOIN models.snapshot_set s ON s.id = p.snapshot_set_id
         LEFT JOIN models.snapshot w ON w.id = s.warehouse_id
         LEFT JOIN models.snapshot c ON c.id = s.central_id
         LEFT JOIN models.snapshot d ON d.id = s.derived_id`,
    );
    const day = (v: unknown): string | null => (v === null || v === undefined ? null : String(v).slice(0, 10));
    const map = (r: Record<string, unknown>): PointerRow => ({
      name: String(r.name),
      snapshot_set_id: Number(r.snapshot_set_id),
      status: String(r.status),
      promoted_at: r.promoted_at ? new Date(r.promoted_at as string).toISOString() : null,
      promoted_age_s: r.promoted_age_s === null || r.promoted_age_s === undefined ? null : Math.round(Number(r.promoted_age_s)),
      warehouse_date: day(r.warehouse_date),
      central_date: day(r.central_date),
      derived_date: day(r.derived_date),
      data_date: day(r.data_date),
      data_age_days: r.data_age_days === null || r.data_age_days === undefined ? null : Number(r.data_age_days),
    });
    const by = (n: string): PointerRow | null => {
      const r = rows.find((x) => x.name === n);
      return r ? map(r) : null;
    };
    return { serving: by('serving'), previous: by('previous') };
  }

  /** The newest backup dump under BACKUP_DIR (its own directory or daily/), by modification time. Names only, never a path. */
  private async loadBackup(): Promise<BackupInfo> {
    if (!this.backupDir) {
      return { configured: false, reason: 'BACKUP_DIR is not set (backups are not visible from this process)' };
    }
    const now = Date.now();
    if (this.backupCache && now - this.backupCache.at < 60_000) return this.backupCache.value;
    let best: { name: string; mtime: number; size: number } | null = null;
    let unreadable = false;
    for (const dir of [this.backupDir, path.join(this.backupDir, 'daily')]) {
      let names: string[];
      try {
        names = await fs.readdir(dir);
      } catch {
        if (dir === this.backupDir) unreadable = true;
        continue;
      }
      for (const name of names) {
        if (!name.endsWith('.dump')) continue;
        try {
          const st = await fs.stat(path.join(dir, name));
          if (st.isFile() && (!best || st.mtimeMs > best.mtime)) best = { name, mtime: st.mtimeMs, size: st.size };
        } catch {
          /* a file that vanished between readdir and stat */
        }
      }
    }
    let value: BackupInfo;
    if (best) {
      value = { configured: true, last_at: new Date(best.mtime).toISOString(), age_s: Math.max(0, Math.round((Date.now() - best.mtime) / 1000)), file: best.name, bytes: best.size };
    } else {
      value = { configured: true, reason: unreadable ? 'BACKUP_DIR cannot be read by this process' : 'no .dump file found under BACKUP_DIR' };
    }
    this.backupCache = { at: Date.now(), value };
    return value;
  }

  private async loadNightly(): Promise<{ max_age_h: number; steps: NightlyStep[]; recent_runs: Array<Record<string, unknown>> }> {
    const latest: Array<Record<string, unknown>> = await this.db.query(
      `SELECT DISTINCT ON (kind) id, kind, status, started_at, finished_at, snapshot_set_id,
              EXTRACT(EPOCH FROM now() - started_at)::float8 AS age_s,
              EXTRACT(EPOCH FROM coalesce(finished_at, now()) - started_at)::float8 AS duration_s
         FROM models.run
        WHERE kind = ANY ($1)
        ORDER BY kind, started_at DESC`,
      [this.nightlyKinds],
    );
    const recent: Array<Record<string, unknown>> = await this.db.query(
      `SELECT id, kind, label, status, started_at, finished_at, snapshot_set_id
         FROM models.run
        ORDER BY started_at DESC
        LIMIT 10`,
    );
    const maxAgeS = this.th.nightlyMaxAgeH * 3600;
    const steps = this.nightlyKinds.map((kind): NightlyStep => {
      const r = latest.find((x) => x.kind === kind);
      if (!r) return { kind, state: 'never_run', stale: true };
      const age = Math.round(Number(r.age_s));
      return {
        kind,
        state: String(r.status) as NightlyStep['state'],
        run_id: Number(r.id),
        started_at: new Date(r.started_at as string).toISOString(),
        finished_at: r.finished_at ? new Date(r.finished_at as string).toISOString() : null,
        age_s: age,
        duration_s: Math.round(Number(r.duration_s)),
        snapshot_set_id: r.snapshot_set_id === null ? null : Number(r.snapshot_set_id),
        stale: age > maxAgeS,
      };
    });
    return {
      max_age_h: this.th.nightlyMaxAgeH,
      steps,
      recent_runs: recent.map((r) => ({
        id: Number(r.id),
        kind: String(r.kind),
        label: (r.label as string | null) ?? null,
        status: String(r.status),
        started_at: new Date(r.started_at as string).toISOString(),
        finished_at: r.finished_at ? new Date(r.finished_at as string).toISOString() : null,
        snapshot_set_id: r.snapshot_set_id === null ? null : Number(r.snapshot_set_id),
      })),
    };
  }

  private async loadAudit(): Promise<{ rows_24h: number; last_at: string | null; written_by_this_process: number; failed_by_this_process: number }> {
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT (SELECT count(*) FROM ops.audit_log WHERE at > now() - interval '24 hours')::int AS rows_24h,
              (SELECT max(at) FROM ops.audit_log) AS last_at`,
    );
    const c = { written: this.audit?.stats.written ?? 0, failed: this.audit?.stats.failed ?? 0 };
    const r = rows[0] ?? {};
    return {
      rows_24h: Number(r.rows_24h ?? 0),
      last_at: r.last_at ? new Date(r.last_at as string).toISOString() : null,
      written_by_this_process: c.written,
      failed_by_this_process: c.failed,
    };
  }

  /** What an operator should look at, derived from the sections. Empty when everything is within its limits. */
  attention(s: Omit<OpsSnapshot, 'attention'> | OpsSnapshot): Attention[] {
    const out: Attention[] = [];
    const th = this.th;
    const alive = (s.workers.value ?? []).filter((w) => w.state === 'alive');

    for (const q of s.queues.value ?? []) {
      if (q.oldest_pending_s !== null && q.oldest_pending_s > th.pendingWarnS) {
        const covered = alive.some((w) => w.queues.includes(q.queue));
        out.push({
          severity: covered ? 'warn' : 'critical',
          code: covered ? 'queue_backlog' : 'queue_without_worker',
          message: covered
            ? `queue ${q.queue}: the oldest waiting job has waited ${Math.round(q.oldest_pending_s / 60)} min (${q.queued} waiting)`
            : `queue ${q.queue}: ${q.queued} job(s) wait (oldest ${Math.round(q.oldest_pending_s / 60)} min) and no worker for it sent a heartbeat in the last ${Math.round(th.heartbeatAliveS / 60)} min`,
        });
      }
    }
    // The estimate workers: every per-car price is made by one. None alive, or none holding the fits of the serving set, is not a queue backlog to wait out.
    const est = s.estimate?.value;
    if (est && this.th.estimateRequired) {
      if (est.alive === 0) {
        out.push({ severity: 'critical', code: 'estimate_worker_missing', message: 'no estimate worker sent a state in the last minute: per-car prices cannot be made (lookups answer "warming" until one starts)' });
      } else if (est.ready === 0) {
        const why = Object.entries(est.not_ready).map(([k, n]) => `${k} x${n}`).join(', ');
        const stuck = Object.keys(est.not_ready).some((k) => k === 'pointer_mismatch' || k === 'load_failed');
        out.push({
          severity: stuck ? 'critical' : 'warn',
          code: 'estimate_fits_not_ready',
          message: `${est.alive} estimate worker(s) alive, none holds the fits of the serving set (${why || 'no reason given'})${stuck ? ': this will not end by waiting, see the worker log' : ''}`,
        });
      }
    }
    if (s.models.configured && !s.models.ready) {
      out.push({ severity: 'warn', code: 'models_not_ready', message: `the Python models service is ${s.models.reachable ? 'not ready' : 'not reachable'}${s.models.reason ? ` (${s.models.reason})` : ''}` });
    }
    const serving = s.serving.value?.serving ?? null;
    if (s.serving.ok && !serving) {
      out.push({ severity: 'warn', code: 'no_serving_snapshot', message: 'no snapshot set is being served' });
    } else if (serving?.data_age_days !== null && serving?.data_age_days !== undefined && serving.data_age_days > th.snapshotMaxAgeDays) {
      out.push({ severity: 'warn', code: 'snapshot_old', message: `the serving snapshot set ${serving.snapshot_set_id} holds data from ${serving.data_date} (${serving.data_age_days} days old; limit ${th.snapshotMaxAgeDays})` });
    }
    if (s.backup.configured) {
      if (s.backup.age_s === undefined) out.push({ severity: 'critical', code: 'backup_missing', message: s.backup.reason ?? 'no backup found' });
      else if (s.backup.age_s > th.backupMaxAgeH * 3600) out.push({ severity: 'critical', code: 'backup_old', message: `the last backup is ${Math.round(s.backup.age_s / 3600)} h old (limit ${th.backupMaxAgeH} h)` });
    }
    const failedSteps = (s.nightly.value?.steps ?? []).filter((x) => x.state === 'failed' && !x.stale);
    for (const st of failedSteps) out.push({ severity: 'warn', code: 'nightly_step_failed', message: `the last run of ${st.kind} failed (run ${st.run_id})` });
    const a = s.audit.value;
    if (a && a.failed_by_this_process > 0) out.push({ severity: 'critical', code: 'audit_write_failures', message: `${a.failed_by_this_process} audit row(s) could not be written by this process` });
    for (const sec of [s.queues, s.workers, s.serving, s.nightly, s.audit, ...(s.estimate ? [s.estimate] : [])] as Array<Section<unknown>>) {
      if (!sec.ok) out.push({ severity: 'warn', code: 'section_unavailable', message: 'a part of the overview could not be read (see the API log)' });
    }
    return out;
  }
}
