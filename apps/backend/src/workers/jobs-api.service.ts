import { Injectable, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/decorators';
import { AuditService } from '../audit/audit.service';
import { apiError } from '../common/api-error';
import { noteHanded, noteMiss, overMissLimit, wasHanded } from './job-access';

/**
 * GET /api/jobs, GET /api/jobs/:id, POST /api/jobs/:id/cancel over ops.v_jobs_detail
 * (docs/contracts/jobs-202.md section 5, schemas/job-status.schema.json).
 *
 * ONE shape for both origins: an ops.job row (public id j<n>) and a legacy scrape_jobs row (s<n>). The database keeps its own
 * words (queued, ...) and a free-text error; this class derives what the schema adds (dead_letter, eta_s, queue_position,
 * error.code, result_url). The status carries no number a price depends on and no email except for admins.
 */

export const JOB_ERROR_CODES = [
  'lease_expired',
  'fit_failed',
  'store_unavailable',
  'cancelled_by_admin',
  'promote_gate_failed',
  'pointer_moved',
  'internal_error',
] as const;
export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

const RETRYABLE: ReadonlySet<string> = new Set(['store_unavailable', 'lease_expired']);
const QUEUES: ReadonlySet<string> = new Set(['estimate', 'batch', 'gpu', 'scrape']);
const API_STATUSES = ['pending', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type ApiJobStatus = (typeof API_STATUSES)[number];
const DB_STATUS_FOR: Record<ApiJobStatus, string> = {
  pending: 'queued', running: 'running', succeeded: 'succeeded', failed: 'failed', cancelled: 'cancelled',
};

export interface JobError {
  code: JobErrorCode;
  message: string;
  retryable: boolean;
}

/**
 * The database keeps only free text (ops.job.error). A worker that fails a job writes the code first, `<code>: <sentence>`;
 * the database itself writes `lease expired after the last attempt` and a cancel reason. Earlier retry notes are joined with
 * ' | ', so the LAST part is the one that ended the job. The message is one line of at most 300 characters: never a stack
 * trace or an SQL fragment.
 */
export function parseJobError(status: 'failed' | 'cancelled', raw: string | null | undefined): JobError {
  const text = String(raw ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();
  const parts = text.split(' | ');
  const last = (parts[parts.length - 1] ?? '').trim();
  const oneLine = (s: string): string => s.split(/\r?\n/)[0].trim().slice(0, 300);
  const mk = (code: JobErrorCode, message: string): JobError => ({ code, message, retryable: RETRYABLE.has(code) });

  if (status === 'cancelled') {
    const m = /^cancelled_by_admin:\s*(.*)$/s.exec(last);
    const reason = oneLine(m ? m[1] : last);
    return mk('cancelled_by_admin', reason && reason.toLowerCase() !== 'cancelled' ? reason : 'Cancelled by an administrator.');
  }
  if (/lease expired after the last attempt/i.test(text)) {
    return mk('lease_expired', 'The worker stopped answering and every retry was used.');
  }
  const m = /^([a-z][a-z0-9_]{1,47}):\s*(.*)$/s.exec(last);
  if (m && (JOB_ERROR_CODES as readonly string[]).includes(m[1])) {
    return mk(m[1] as JobErrorCode, oneLine(m[2]) || 'The job failed.');
  }
  return mk('internal_error', oneLine(last) || 'The job failed.');
}

/** {fraction, step} only, as the schema allows; null when the job reported nothing usable. */
export function shapeProgress(raw: unknown): { fraction?: number | null; step?: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  const out: { fraction?: number | null; step?: string } = {};
  let f: number | null = null;
  if (typeof p.fraction === 'number' && Number.isFinite(p.fraction)) f = p.fraction;
  else if (typeof p.done === 'number' && typeof p.total === 'number' && p.total > 0 && Number.isFinite(p.done)) f = p.done / p.total;
  if (f !== null) out.fraction = Math.min(1, Math.max(0, f));
  if (typeof p.step === 'string' && /^[a-z][a-z0-9_]{1,47}$/.test(p.step)) out.step = p.step;
  return Object.keys(out).length ? out : null;
}

export interface JobStatusBody {
  id: string;
  kind: string;
  queue?: string;
  status: ApiJobStatus;
  dead_letter: boolean;
  attempts: number;
  max_attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  eta_s: number | null;
  queue_position: number | null;
  progress: { fraction?: number | null; step?: string } | null;
  result_url: string | null;
  error: JobError | null;
  requested_by: string | null;
  rid: string;
}

interface DetailRow {
  public_id: string;
  origin: 'platform' | 'scrape';
  id: string | number;
  kind: string;
  queue: string;
  status: string;
  attempts: number;
  max_attempts: number;
  requested_by: string | null;
  message: string | null;
  args: Record<string, unknown> | null;
  progress: unknown;
  created_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
}

const iso = (v: Date | string | null | undefined): string | null => {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const isAdmin = (u: AuthUser): boolean => u.role === 'admin' || u.role === 'superadmin';

const isRequester = (user: AuthUser, row: { requested_by: string | null }): boolean =>
  !!row.requested_by && !!user.email && row.requested_by.trim().toLowerCase() === user.email.trim().toLowerCase();

/**
 * The kind rule: every kind is readable by admin and above or by the user who requested it. A price.* job passes this first
 * gate for everyone, because a price lookup is SHARED (Python dedupes identical requests, ops.job.requested_by names only the
 * first asker); who may actually read it is decided per user in JobsApiService.mayReadShared (owner-only: admin, requester,
 * a user the gateway handed the id to, or a user whose own audited read of that VIN the job answers). What a price job says
 * about WHICH car is not part of that: see `mayRepeat` in shape().
 */
export function canReadJob(user: AuthUser, row: { kind: string; requested_by: string | null }): boolean {
  if (row.kind.startsWith('price.')) return true;
  if (isAdmin(user)) return true;
  return isRequester(user, row);
}

/** The VIN a price.* job answers (ops.job.args.inputs.car.vin), upper case, or null. */
export function priceJobVin(row: { args: Record<string, unknown> | null }): string | null {
  const inputs = (row.args as { inputs?: { car?: { vin?: unknown } } } | null)?.inputs;
  const v = inputs?.car?.vin;
  return typeof v === 'string' && /^[A-Za-z0-9]{6,17}$/.test(v) ? v.toUpperCase() : null;
}

/** How far back an audited read of the VIN lets a user read the shared price job of that VIN. */
const SHARED_READ_WINDOW = '7 days';

const PUBLIC_ID_RE = /^([js])([0-9]{1,18})$/;

@Injectable()
export class JobsApiService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private notFound() {
    return apiError(404, 'job_not_found', 'No such job.');
  }

  private async fetch(publicId: string): Promise<DetailRow | null> {
    if (!PUBLIC_ID_RE.test(publicId)) return null;
    const rows: DetailRow[] = await this.dataSource.query(
      `SELECT public_id, origin, id::text AS id, kind, queue, status, attempts, max_attempts, requested_by, message, args, progress,
              created_at, started_at, finished_at
         FROM ops.v_jobs_detail WHERE public_id = $1`,
      [publicId],
    );
    return rows[0] ?? null;
  }

  /** Median duration in seconds of the last 20 succeeded jobs of a kind, or null when there is no history. */
  private async medianSeconds(kind: string): Promise<number | null> {
    const rows: Array<{ median: string | number | null }> = await this.dataSource.query(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (t.finished_at - t.started_at))) AS median
         FROM (SELECT started_at, finished_at FROM ops.v_jobs_detail
                WHERE kind = $1 AND status = 'succeeded' AND started_at IS NOT NULL AND finished_at IS NOT NULL
                ORDER BY created_at DESC LIMIT 20) t`,
      [kind],
    );
    const m = rows[0]?.median;
    return m === null || m === undefined || !Number.isFinite(Number(m)) ? null : Number(m);
  }

  /** 0 = running now, 1 = next; null when the job is not waiting or the position is unknown. */
  private async queuePosition(row: DetailRow): Promise<number | null> {
    if (row.status === 'running') return 0;
    if (row.status !== 'queued') return null;
    if (row.origin === 'platform') {
      const rows: Array<{ queue_position: string | number | null }> = await this.dataSource.query(
        'SELECT queue_position FROM ops.job_status($1)', [row.id]);
      const p = rows[0]?.queue_position;
      return p === null || p === undefined ? null : Number(p);
    }
    const rows: Array<{ ahead: string }> = await this.dataSource.query(
      `SELECT count(*)::text AS ahead FROM public.scrape_jobs WHERE status = 'pending' AND queue = $1 AND id < $2`, [row.queue, row.id]);
    return Number(rows[0]?.ahead ?? 0) + 1;
  }

  private async shape(row: DetailRow, user: AuthUser, rid: string, extras: boolean): Promise<JobStatusBody> {
    const status: ApiJobStatus = row.status === 'queued' ? 'pending' : (row.status as ApiJobStatus);
    const attempts = Number(row.attempts);
    const maxAttempts = Number(row.max_attempts);
    let eta: number | null = null;
    let position: number | null = null;
    if (extras && (status === 'pending' || status === 'running')) {
      position = await this.queuePosition(row);
      const median = await this.medianSeconds(row.kind);
      if (median !== null) {
        if (status === 'running') {
          const started = row.started_at ? new Date(row.started_at).getTime() : Date.now();
          const remaining = median - (Date.now() - started) / 1000;
          eta = remaining > 0 ? Math.round(remaining) : null;
        } else {
          eta = Math.round(median * Math.max(1, position ?? 1));
        }
      }
    }
    // result_url is the ORIGINAL request, which names the VIN and the repair figure somebody looked up. Identical lookups share one job, and job ids are sequential, so it goes
    // only to the person who asked and to an admin; anyone else polling the same job gets null and repeats the request URL their own 202 carried (the kit does exactly that).
    const mayRepeat = isAdmin(user) || isRequester(user, row);
    const resultUrl = status === 'succeeded' && mayRepeat && row.args && typeof row.args.result_url === 'string'
      && row.args.result_url.startsWith('/api/') && row.args.result_url.length <= 2000
      ? row.args.result_url : null;
    const body: JobStatusBody = {
      id: row.public_id,
      kind: row.kind,
      status,
      dead_letter: status === 'failed' && attempts >= maxAttempts,
      attempts,
      max_attempts: maxAttempts,
      created_at: iso(row.created_at) as string,
      started_at: iso(row.started_at),
      finished_at: iso(row.finished_at),
      eta_s: eta,
      queue_position: position,
      progress: shapeProgress(row.progress),
      result_url: resultUrl,
      error: status === 'failed' || status === 'cancelled' ? parseJobError(status, row.message) : null,
      requested_by: isAdmin(user) ? row.requested_by : null,
      rid,
    };
    if (QUEUES.has(row.queue)) body.queue = row.queue;
    return body;
  }

  /** GET /api/jobs/:id. Anyone who may not read it gets the same 404 as an unknown id, so ids cannot be probed. */
  async get(publicId: string, user: AuthUser, rid: string): Promise<JobStatusBody> {
    if (overMissLimit(user?.email)) throw this.tooManyMisses();
    const row = await this.fetch(publicId);
    if (!row || !canReadJob(user, row) || !(await this.mayReadShared(row, publicId, user, rid))) {
      if (noteMiss(user?.email)) throw this.tooManyMisses();
      throw this.notFound();
    }
    return this.shape(row, user, rid, true);
  }

  /**
   * A price.* job is owner-only (security finding 'price.* job status readable by any signed-in user'): admin and above, its
   * requester, a user the gateway handed this id to in a 202 (job-access.ts, process memory), or - so a poll survives a
   * restart or reaches another replica - a user whose own audited, successful read of THIS job's VIN (ops.audit_log, route
   * class vin) is at most 7 days old: that user asked for this car's price and may follow the shared lookup. Anyone else gets
   * the 404 of an unknown id, and the refusal is audited (jobs.get, outcome denied; at most one row per user per minute).
   */
  private async mayReadShared(row: DetailRow, publicId: string, user: AuthUser, rid: string): Promise<boolean> {
    if (!row.kind.startsWith('price.') || isAdmin(user) || isRequester(user, row)) return true;
    const email = String(user?.email ?? '').trim().toLowerCase();
    if (!email) return false;
    if (wasHanded(publicId, email)) return true;
    const vin = priceJobVin(row);
    if (vin) {
      try {
        const hit: unknown[] = await this.dataSource.query(
          `SELECT 1 FROM ops.audit_log
            WHERE resource_type = 'vin' AND resource_id = $1 AND lower(actor) = $2 AND outcome = 'ok'
              AND at > now() - interval '${SHARED_READ_WINDOW}'
            LIMIT 1`,
          [vin, email],
        );
        if (hit.length) {
          noteHanded(publicId, email);
          return true;
        }
      } catch {
        /* no audit table (tests, a broken DB): fall through to the refusal */
      }
    }
    void this.audit?.record({
      rid,
      actor: user?.email ?? null,
      actorRole: user?.role ?? null,
      action: 'jobs.get',
      resourceType: 'job',
      resourceId: publicId,
      outcome: 'denied',
      detail: { reason: 'not_owner', kind: row.kind },
      coalesce: { key: `jobs.get.denied|${email}`, windowMs: 60_000 },
    });
    return false;
  }

  private tooManyMisses() {
    return apiError(429, 'rate_limited', 'Too many unknown jobs asked for. Wait a few minutes.', { retryAfterS: 60 });
  }

  /** GET /api/jobs (admin and above): newest first. */
  async list(
    q: { status?: string; kind?: string; queue?: string; limit?: unknown },
    user: AuthUser,
    rid: string,
  ): Promise<{ items: JobStatusBody[] }> {
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.status !== undefined && q.status !== '') {
      if (!(API_STATUSES as readonly string[]).includes(q.status)) {
        throw apiError(422, 'validation_failed', `status must be one of ${API_STATUSES.join(', ')}.`, {
          details: [{ field: 'status', issue: 'is_in' }],
        });
      }
      args.push(DB_STATUS_FOR[q.status as ApiJobStatus]);
      where.push(`status = $${args.length}`);
    }
    if (q.kind) {
      args.push(String(q.kind).slice(0, 80));
      where.push(`kind = $${args.length}`);
    }
    if (q.queue) {
      args.push(String(q.queue).slice(0, 40));
      where.push(`queue = $${args.length}`);
    }
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(q.limit)) || 50));
    args.push(limit);
    const rows: DetailRow[] = await this.dataSource.query(
      `SELECT public_id, origin, id::text AS id, kind, queue, status, attempts, max_attempts, requested_by, message, args, progress,
              created_at, started_at, finished_at
         FROM ops.v_jobs_detail ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY created_at DESC, id DESC LIMIT $${args.length}`,
      args,
    );
    return { items: await Promise.all(rows.map((r) => this.shape(r, user, rid, false))) };
  }

  /** POST /api/jobs/:id/cancel (admin and above). A queued job is cancelled at once; a running one at its next heartbeat. */
  async cancel(publicId: string, user: AuthUser, rid: string): Promise<JobStatusBody> {
    const row = await this.fetch(publicId);
    if (!row) throw this.notFound();
    const reason = `cancelled_by_admin: cancelled by ${user.email}`.slice(0, 300);
    const out: Array<{ outcome: string | null }> = row.origin === 'platform'
      ? await this.dataSource.query('SELECT ops.cancel($1::bigint, $2) AS outcome', [row.id, reason])
      : await this.dataSource.query('SELECT ops.scrape_cancel($1::integer, $2) AS outcome', [row.id, reason]);
    if (out[0]?.outcome === null || out[0]?.outcome === undefined) throw this.notFound();
    const fresh = await this.fetch(publicId);
    if (!fresh) throw this.notFound();
    return this.shape(fresh, user, rid, true);
  }
}
