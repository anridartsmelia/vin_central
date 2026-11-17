import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export type AuditOutcome = 'ok' | 'denied' | 'error';

/** One row of ops.audit_log (docs: platform-db/sql/ops/0003_audit_service.sql). */
export interface AuditEntry {
  /** The request id (X-Request-Id). */
  rid?: string | null;
  /** User email, or the name of a service client. */
  actor?: string | null;
  actorRole?: string | null;
  /** 1 to 100 characters. By convention the route id of docs/contracts/route-policy.json, e.g. `dealers.get`. */
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  outcome?: AuditOutcome;
  ip?: string | null;
  /** Free JSON. Passed through scrubDetail(): secrets are replaced, strings and arrays are cut, the size is capped. */
  detail?: Record<string, unknown>;
  /**
   * Write at most one row per `windowMs` for this key; the rows that were left out are counted in the next row's
   * detail.suppressed. Used for the one thing an outsider can make us record at will: a locked login.
   */
  coalesce?: { key: string; windowMs: number };
}

const SECRET_KEY = /pass(word)?|secret|token|cookie|authorization|api[-_]?key|private|credential|csrf|session/i;
const MAX_STRING = 300;
const MAX_ARRAY = 50;
const MAX_DEPTH = 4;
const MAX_DETAIL_BYTES = 8000;

/**
 * Makes `detail` safe to store forever: a value under a key that looks like a secret is replaced, strings are cut at 300
 * characters, arrays at 50 items, nesting at 4 levels, and the whole document at 8 kB (then only its key names are kept).
 * The audit log is append-only for two years, so what goes in must never be something that has to be taken out again.
 */
export function scrubDetail(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...` : value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return '[nested]';
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((v) => scrubDetail(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) {
      out[k.slice(0, 80)] = SECRET_KEY.test(k) ? '[redacted]' : scrubDetail(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function boundedDetail(detail: Record<string, unknown> | undefined): Record<string, unknown> {
  const d = (scrubDetail(detail ?? {}) ?? {}) as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(d)) > MAX_DETAIL_BYTES) return { truncated: true, keys: Object.keys(d).slice(0, 40) };
  return d;
}

/** Control characters and anything past `max` characters are removed: a value from a request is stored as text, never trusted. */
export function cleanText(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  // eslint-disable-next-line no-control-regex
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return s ? s.slice(0, max) : null;
}

export interface AuditStats {
  written: number;
  failed: number;
  suppressed: number;
  lastWriteAt: string | null;
  lastFailureAt: string | null;
}

/**
 * Writes ops.audit_log, the append-only record of who read or changed what (VIN and dealer reads, login attempts, admin writes),
 * each row carrying the request id that the JSON request log and the job rows share.
 *
 * record() never throws: it returns false when the row could not be written, and the caller decides what that means (the
 * interceptor refuses a VIN or dealer READ it could not record, see AuditInterceptor). The table is written only by this API
 * (role vin_core); no other role has a privilege on it.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');
  private readonly coalesced = new Map<string, { at: number; skipped: number }>();
  readonly stats: AuditStats = { written: 0, failed: 0, suppressed: 0, lastWriteAt: null, lastFailureAt: null };
  /** AUDIT_FAIL_CLOSED (default true): a VIN or dealer read whose audit row cannot be written is refused, not served unrecorded. */
  readonly failClosed: boolean;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    config: ConfigService,
  ) {
    this.failClosed = (config.get<string>('AUDIT_FAIL_CLOSED') ?? 'true').trim().toLowerCase() !== 'false';
  }

  async record(entry: AuditEntry): Promise<boolean> {
    return this.recordMany([entry]);
  }

  /** One round trip for several rows (a request that touches several VINs). Returns true when every row that was due is stored. */
  async recordMany(entries: AuditEntry[]): Promise<boolean> {
    const rows: AuditEntry[] = [];
    const now = Date.now();
    for (const e of entries) {
      if (e.coalesce) {
        const prev = this.coalesced.get(e.coalesce.key);
        if (prev && now - prev.at < e.coalesce.windowMs) {
          prev.skipped++;
          this.stats.suppressed++;
          continue;
        }
        const skipped = prev?.skipped ?? 0;
        this.coalesced.set(e.coalesce.key, { at: now, skipped: 0 });
        if (this.coalesced.size > 5000) this.sweep(now);
        rows.push(skipped ? { ...e, detail: { ...(e.detail ?? {}), suppressed: skipped } } : e);
      } else {
        rows.push(e);
      }
    }
    if (!rows.length) return true;

    const values: unknown[] = [];
    const tuples = rows.map((e, i) => {
      const b = i * 9;
      values.push(
        cleanText(e.rid, 64),
        cleanText(e.actor, 254),
        cleanText(e.actorRole, 32),
        cleanText(e.action, 100) ?? 'unknown',
        cleanText(e.resourceType, 64),
        cleanText(e.resourceId, 200),
        e.outcome ?? 'ok',
        cleanText(e.ip, 64),
        JSON.stringify(boundedDetail(e.detail)),
      );
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9}::jsonb)`;
    });
    try {
      await this.db.query(
        `INSERT INTO ops.audit_log (request_id, actor, actor_role, action, resource_type, resource_id, outcome, ip, detail) VALUES ${tuples.join(', ')}`,
        values,
      );
      this.stats.written += rows.length;
      this.stats.lastWriteAt = new Date().toISOString();
      return true;
    } catch (e) {
      this.stats.failed += rows.length;
      this.stats.lastFailureAt = new Date().toISOString();
      // The message of a database error never holds a value of ours; the rid lets an operator find the request.
      this.logger.error(`audit row not written (${rows.length} row(s), rid ${rows[0].rid ?? '-'}, action ${rows[0].action}): ${(e as Error).message}`);
      return false;
    }
  }

  private sweep(now: number): void {
    for (const [k, v] of this.coalesced) if (now - v.at > 3_600_000) this.coalesced.delete(k);
  }
}
