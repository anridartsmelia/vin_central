/**
 * The shapes this page reads, copied from apps/backend/src/ops/ops.service.ts (OpsSnapshot) and
 * apps/backend/src/health/health.service.ts (PlatformHealth). Only the fields the page shows;
 * everything is optional-tolerant because a section can fail on its own (Section.ok = false).
 */
export interface Section<T> { ok: boolean; error?: string; value: T | null }

export interface QueueRow {
  queue: string; queued: number; scheduled: number; running: number;
  failed_24h?: number; succeeded_24h?: number;
  oldest_pending_s: number | null; longest_running_s: number | null; workers_alive: number;
}
export interface WorkerRow {
  worker: string; role: string | null; host: string | null; queues: string[];
  current_job_id: string | null; last_seen_at: string; age_s: number; state: 'alive' | 'stale' | 'gone';
}
export interface PointerRow {
  name: string; snapshot_set_id: number; status: string; promoted_at: string | null; promoted_age_s: number | null;
  warehouse_date: string | null; central_date: string | null; derived_date: string | null;
  data_date: string | null; data_age_days: number | null;
}
export interface BackupInfo { configured: boolean; reason?: string; last_at?: string; age_s?: number; file?: string; bytes?: number }
export interface NightlyStep {
  kind: string; state: 'succeeded' | 'failed' | 'running' | 'queued' | 'cancelled' | 'never_run';
  finished_at?: string | null; age_s?: number; stale: boolean;
}
export interface Attention { severity: 'warn' | 'critical'; code: string; message: string }
export interface ModelsStatus { configured: boolean; reachable: boolean; ready: boolean; state?: string; reason?: string }

export interface OpsSnapshot {
  generated_at: string;
  database: { ok: boolean; latency_ms: number };
  queues: Section<QueueRow[]>;
  workers: Section<WorkerRow[]>;
  estimate?: Section<{ alive: number; ready: number }>;
  models: ModelsStatus;
  serving: Section<{ serving: PointerRow | null; previous: PointerRow | null }>;
  backup: BackupInfo;
  nightly: Section<{ max_age_h: number; steps: NightlyStep[] }>;
  attention: Attention[];
}

export interface PlatformHealth {
  status: 'ok' | 'degraded' | 'down';
  generated_at: string;
  checks: Array<{ name: string; ok: boolean; severity: 'critical' | 'warn' | 'info'; detail: string }>;
  scheduler_enabled: boolean;
  attention: Attention[];
}
