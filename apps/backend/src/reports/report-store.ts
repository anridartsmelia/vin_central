import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { ReportParams } from './report-request';

/** One ops.vin_report row (migration ops/0200_vin_report.sql). */
export interface ReportRow {
  id: string;
  vin: string;
  created_by_id: number;
  created_by: string;
  created_role: string;
  modules: string[];
  params: ReportParams;
  idem_key: string;
  status: string;
  module_state: Record<string, any>;
  results: Record<string, any>;
  summary: Record<string, any> | null;
  as_of: string;
  snapshot_set_id: string | null;
  spend_cents: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  cancel_requested_at: string | null;
  expires_at: string;
}

export interface ProgressPatch {
  status?: string;
  module_state?: Record<string, any>;
  results?: Record<string, any>;
  summary?: Record<string, any> | null;
  snapshot_set_id?: string | null;
  spend_cents?: number;
  started?: boolean;
  finished?: boolean;
}

/** Persistence port of the reports module (stubbed in the unit tests). */
export interface ReportStorePort {
  insert(r: Omit<ReportRow, 'id' | 'created_at' | 'started_at' | 'finished_at' | 'cancel_requested_at' | 'expires_at' | 'summary' | 'snapshot_set_id' | 'spend_cents' | 'results'>): Promise<ReportRow>;
  get(id: string): Promise<ReportRow | null>;
  /** `finished`: also reuse a 'partial' run, unless one of its modules failed (a free re-view; a failed source gets another try). */
  findIdem(creatorId: number, key: string, withinMinutes: number, o?: { finished?: boolean }): Promise<ReportRow | null>;
  countActive(creatorId: number): Promise<number>;
  /** Reports this user created in the last `minutes` (the per-user start limit). */
  countSince?(creatorId: number, minutes: number): Promise<number>;
  list(q: { creatorId: number | null; vin: string | null; page: number; size: number }): Promise<{ items: ReportRow[]; total: number }>;
  patch(id: string, p: ProgressPatch): Promise<void>;
  requestCancel(id: string): Promise<ReportRow | null>;
  cancelRequested(id: string): Promise<boolean>;
  /**
   * Queued or running reports whose runner lease has expired (no renewal for `leaseSeconds`; a row never leased counts from
   * started_at, else created_at). Rows held by a live replica are NOT returned: that replica is still running them.
   */
  unfinished(leaseSeconds: number): Promise<ReportRow[]>;
  /**
   * Renews the lease of the reports this process holds; returns the ids still queued/running (an id missing from the answer has
   * been finished or recovered elsewhere: the holder stops working on it).
   */
  heartbeat?(runnerId: string, ids: string[]): Promise<string[]>;
  /** Ends a recovered row only while its lease is still expired (two replicas recovering at once, or a holder that came back). */
  patchIfStale?(id: string, leaseSeconds: number, p: ProgressPatch): Promise<boolean>;
  purgeExpired(): Promise<number>;
}

/** Postgres 42703 undefined_column: the lease migration (ops/0201) is not applied yet. */
export function isMissingLeaseColumn(e: unknown): boolean {
  const x = e as { code?: unknown; driverError?: { code?: unknown }; message?: unknown } | null;
  const code = String(x?.code ?? x?.driverError?.code ?? '');
  return code === '42703' && /runner_id|heartbeat_at/.test(String(x?.message ?? ''));
}

/**
 * Without the lease columns (ops/0201 not applied) recovery cannot tell a live replica's report from an orphan; it then ends only
 * reports older than this, far longer than any report runs (the sum of the module time limits is a few minutes).
 */
export const NO_LEASE_STALE_MINUTES = 30;

const COLS = `id::text AS id, vin, created_by_id, created_by, created_role, modules, params, idem_key, status, module_state, results, summary,
  to_char(as_of, 'YYYY-MM-DD') AS as_of, snapshot_set_id, spend_cents, created_at, started_at, finished_at, cancel_requested_at, expires_at`;
const LIST_COLS = `id::text AS id, vin, created_by_id, created_by, created_role, modules, params, idem_key, status, '{}'::jsonb AS module_state,
  '{}'::jsonb AS results, summary, to_char(as_of, 'YYYY-MM-DD') AS as_of, snapshot_set_id, spend_cents, created_at, started_at, finished_at,
  cancel_requested_at, expires_at`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ReportStore implements ReportStorePort {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async insert(r: Parameters<ReportStorePort['insert']>[0]): Promise<ReportRow> {
    const [row] = await this.db.query(
      `INSERT INTO ops.vin_report (vin, created_by_id, created_by, created_role, modules, params, idem_key, status, module_state, as_of)
       VALUES ($1, $2, $3, $4, $5::text[], $6::jsonb, $7, $8, $9::jsonb, $10::date) RETURNING ${COLS}`,
      [r.vin, r.created_by_id, r.created_by, r.created_role, r.modules, JSON.stringify(r.params), r.idem_key, r.status, JSON.stringify(r.module_state), r.as_of],
    );
    return row;
  }

  async get(id: string): Promise<ReportRow | null> {
    if (!UUID.test(id)) return null;
    const [row] = await this.db.query(`SELECT ${COLS} FROM ops.vin_report WHERE id = $1::uuid`, [id]);
    return row ?? null;
  }

  async findIdem(creatorId: number, key: string, withinMinutes: number, o?: { finished?: boolean }): Promise<ReportRow | null> {
    const statusSql = o?.finished
      ? `(status IN ('queued','running','done')
           OR (status = 'partial' AND NOT EXISTS (SELECT 1 FROM jsonb_each(module_state) e WHERE e.value->>'status' = 'failed')))`
      : `status IN ('queued','running','done')`;
    const [row] = await this.db.query(
      `SELECT ${COLS} FROM ops.vin_report
        WHERE idem_key = $1 AND created_by_id = $2 AND created_at > now() - make_interval(mins => $3)
          AND ${statusSql}
        ORDER BY created_at DESC LIMIT 1`,
      [key, creatorId, withinMinutes],
    );
    return row ?? null;
  }

  async countSince(creatorId: number, minutes: number): Promise<number> {
    const [r] = await this.db.query(
      `SELECT count(*)::int AS n FROM ops.vin_report WHERE created_by_id = $1 AND created_at > now() - make_interval(mins => $2)`,
      [creatorId, minutes],
    );
    return Number(r?.n ?? 0);
  }

  async countActive(creatorId: number): Promise<number> {
    const [r] = await this.db.query(
      `SELECT count(*)::int AS n FROM ops.vin_report WHERE created_by_id = $1 AND status IN ('queued','running')`,
      [creatorId],
    );
    return Number(r?.n ?? 0);
  }

  async list(q: { creatorId: number | null; vin: string | null; page: number; size: number }) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.creatorId !== null) {
      args.push(q.creatorId);
      where.push(`created_by_id = $${args.length}`);
    }
    if (q.vin) {
      args.push(q.vin);
      where.push(`vin = $${args.length}`);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [{ n }] = await this.db.query(`SELECT count(*)::int AS n FROM ops.vin_report ${w}`, args);
    const items = await this.db.query(
      `SELECT ${LIST_COLS} FROM ops.vin_report ${w} ORDER BY created_at DESC LIMIT ${q.size} OFFSET ${(q.page - 1) * q.size}`,
      args,
    );
    return { items, total: Number(n) };
  }

  async patch(id: string, p: ProgressPatch): Promise<void> {
    const sets: string[] = [];
    const args: unknown[] = [id];
    const add = (sql: string, v: unknown) => {
      args.push(v);
      sets.push(sql.replace('?', `$${args.length}`));
    };
    if (p.status !== undefined) add('status = ?', p.status);
    if (p.module_state !== undefined) add('module_state = ?::jsonb', JSON.stringify(p.module_state));
    if (p.results !== undefined) add('results = ?::jsonb', JSON.stringify(p.results));
    if (p.summary !== undefined) add('summary = ?::jsonb', p.summary === null ? null : JSON.stringify(p.summary));
    if (p.snapshot_set_id !== undefined) add('snapshot_set_id = ?', p.snapshot_set_id);
    if (p.spend_cents !== undefined) add('spend_cents = ?', p.spend_cents);
    if (p.started) sets.push('started_at = COALESCE(started_at, now())');
    if (p.finished) sets.push('finished_at = now()');
    if (!sets.length) return;
    await this.db.query(`UPDATE ops.vin_report SET ${sets.join(', ')} WHERE id = $1::uuid`, args);
  }

  async requestCancel(id: string): Promise<ReportRow | null> {
    if (!UUID.test(id)) return null;
    const [row] = await this.db.query(
      `UPDATE ops.vin_report SET cancel_requested_at = COALESCE(cancel_requested_at, now())
        WHERE id = $1::uuid AND status IN ('queued','running') RETURNING ${COLS}`,
      [id],
    );
    return row ?? null;
  }

  async cancelRequested(id: string): Promise<boolean> {
    const [r] = await this.db.query(`SELECT cancel_requested_at IS NOT NULL AS c FROM ops.vin_report WHERE id = $1::uuid`, [id]);
    return !!r?.c;
  }

  private leaseMissing = false;

  async unfinished(leaseSeconds: number): Promise<ReportRow[]> {
    if (!this.leaseMissing) {
      try {
        return await this.db.query(
          `SELECT ${COLS} FROM ops.vin_report
            WHERE status IN ('queued','running')
              AND COALESCE(heartbeat_at, started_at, created_at) < now() - make_interval(secs => $1)
            ORDER BY created_at`,
          [leaseSeconds],
        );
      } catch (e) {
        if (!isMissingLeaseColumn(e)) throw e;
        this.leaseMissing = true;
      }
    }
    return this.db.query(
      `SELECT ${COLS} FROM ops.vin_report
        WHERE status IN ('queued','running') AND COALESCE(started_at, created_at) < now() - make_interval(mins => $1)
        ORDER BY created_at`,
      [NO_LEASE_STALE_MINUTES],
    );
  }

  async heartbeat(runnerId: string, ids: string[]): Promise<string[]> {
    const valid = ids.filter((i) => UUID.test(i));
    if (!valid.length) return [];
    if (this.leaseMissing) return valid;
    try {
      const r = await this.db.query(
        `UPDATE ops.vin_report SET runner_id = $1, heartbeat_at = now()
          WHERE id = ANY($2::uuid[]) AND status IN ('queued','running') RETURNING id::text AS id`,
        [runnerId, valid],
      );
      // node-postgres through TypeORM: [rows, rowCount] for an UPDATE ... RETURNING
      const rows: { id: string }[] = Array.isArray(r) && Array.isArray(r[0]) ? r[0] : r;
      return rows.map((x) => x.id);
    } catch (e) {
      if (!isMissingLeaseColumn(e)) throw e;
      this.leaseMissing = true;
      return valid;
    }
  }

  async patchIfStale(id: string, leaseSeconds: number, p: ProgressPatch): Promise<boolean> {
    // the lease is re-checked in the same statement that ends the row: a holder that renewed in between keeps its report
    const cond = this.leaseMissing
      ? `COALESCE(started_at, created_at) < now() - make_interval(mins => ${NO_LEASE_STALE_MINUTES})`
      : `COALESCE(heartbeat_at, started_at, created_at) < now() - make_interval(secs => ${Math.max(0, Math.floor(Number(leaseSeconds) || 0))})`;
    const sets: string[] = [];
    const args: unknown[] = [id];
    const add = (sql: string, v: unknown) => {
      args.push(v);
      sets.push(sql.replace('?', `$${args.length}`));
    };
    if (p.status !== undefined) add('status = ?', p.status);
    if (p.module_state !== undefined) add('module_state = ?::jsonb', JSON.stringify(p.module_state));
    if (p.summary !== undefined) add('summary = ?::jsonb', p.summary === null ? null : JSON.stringify(p.summary));
    if (p.spend_cents !== undefined) add('spend_cents = ?', p.spend_cents);
    if (p.finished) sets.push('finished_at = now()');
    if (!sets.length) return false;
    const r = await this.db.query(
      `UPDATE ops.vin_report SET ${sets.join(', ')} WHERE id = $1::uuid AND status IN ('queued','running') AND ${cond} RETURNING id`,
      args,
    );
    // node-postgres through TypeORM: [rows, rowCount] for an UPDATE ... RETURNING
    const rows = Array.isArray(r) && Array.isArray(r[0]) ? r[0] : r;
    return Array.isArray(rows) && rows.length > 0;
  }

  async purgeExpired(): Promise<number> {
    const r = await this.db.query(`DELETE FROM ops.vin_report WHERE expires_at < now()`);
    // node-postgres through TypeORM: [rows, rowCount] for a DELETE
    return Array.isArray(r) && typeof r[1] === 'number' ? r[1] : 0;
  }
}
