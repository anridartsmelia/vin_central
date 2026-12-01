import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { Evidence, FailReason, SourceKey, SourceOutcome } from './expertise.sources';
import type { CheckStatus } from './expertise.view';

/** Postgres unique_violation: the one-check-per-VIN index refused a second insert. */
const UNIQUE_VIOLATION = '23505';

export interface CheckRow {
  id: number;
  vin: string;
  status: CheckStatus;
  vehicle: string | null;
  guarantee: Record<string, unknown> | null;
  damage: Record<string, unknown> | null;
  photoUrls: string[];
  photosNote: string | null;
  error: string | null;
  /** Why it stopped, for the app (not_found, collect_failed, collect_timeout, ai_off, cap, ai_failed, interrupted, no_data). */
  errorCode: string | null;
  /** The check this one re-did (check again), or null. */
  previousId: number | null;
  /** A check again that brought no new data reuses this earlier check's answer instead of buying a new one. */
  answerFrom: number | null;
  model: string | null;
  promptSha: string | null;
  inputTokens: number;
  outputTokens: number;
  costCents: number;
  requestedBy: number;
  requestedEmail: string;
  createdAt: Date;
  updatedAt: Date;
  firstAnswerAt: Date | null;
  finishedAt: Date | null;
}

export interface HistoryRow {
  id: number;
  vin: string;
  status: CheckStatus;
  errorCode: string | null;
  vehicle: string | null;
  /** The first analysed photo, for the thumbnail; null before the photos are fetched. */
  thumb: string | null;
  guarantee: Record<string, unknown> | null;
  damage: Record<string, unknown> | null;
  lastAt: Date;
  feedbackSent: boolean;
}

/** One check of a VIN, for the car's run history. */
export interface RunRow {
  id: number;
  status: CheckStatus;
  errorCode: string | null;
  requestedEmail: string;
  createdAt: Date;
  finishedAt: Date | null;
  hasAnswer: boolean;
  answerFrom: number | null;
  previousId: number | null;
}

export interface WrongItem {
  key: string;
  comment: string | null;
}

/** Columns update() may set, with their SQL names. Anything else is refused, so a patch can never name a column it should not. */
const COLUMNS: Record<string, string> = {
  status: 'status',
  vehicle: 'vehicle',
  guarantee: 'guarantee',
  damage: 'damage',
  photoUrls: 'photo_urls',
  photosNote: 'photos_note',
  error: 'error',
  errorCode: 'error_code',
  answerFrom: 'answer_from',
  inputTokens: 'input_tokens',
  outputTokens: 'output_tokens',
  costCents: 'cost_cents',
  firstAnswerAt: 'first_answer_at',
  finishedAt: 'finished_at',
};
const JSON_COLUMNS = new Set(['guarantee', 'damage', 'photo_urls']);

const SELECT = `id, vin, status, vehicle, guarantee, damage, photo_urls, photos_note, error, error_code, previous_id, answer_from, model, prompt_sha,
  input_tokens, output_tokens, cost_cents, requested_by, requested_email, created_at, updated_at, first_answer_at, finished_at`;

function toRow(r: Record<string, any>): CheckRow {
  return {
    id: Number(r.id),
    vin: r.vin,
    status: r.status,
    vehicle: r.vehicle ?? null,
    guarantee: r.guarantee ?? null,
    damage: r.damage ?? null,
    photoUrls: Array.isArray(r.photo_urls) ? r.photo_urls : [],
    photosNote: r.photos_note ?? null,
    error: r.error ?? null,
    errorCode: r.error_code ?? null,
    previousId: r.previous_id == null ? null : Number(r.previous_id),
    answerFrom: r.answer_from == null ? null : Number(r.answer_from),
    model: r.model ?? null,
    promptSha: r.prompt_sha ?? null,
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    costCents: Number(r.cost_cents ?? 0),
    requestedBy: Number(r.requested_by),
    requestedEmail: r.requested_email,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    firstAnswerAt: r.first_answer_at ?? null,
    finishedAt: r.finished_at ?? null,
  };
}

/** The UPDATE ... RETURNING answer of TypeORM's Postgres driver is [rows, count]; everything else is the rows. */
function rowsOf(result: unknown): Record<string, any>[] {
  if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') {
    return result[0] as Record<string, any>[];
  }
  return Array.isArray(result) ? (result as Record<string, any>[]) : [];
}

/** ops.expertise_* (platform-db/sql/ops/0400_expertise.sql), raw SQL like the other ops stores. */
@Injectable()
export class ExpertiseStore {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async ready(): Promise<boolean> {
    try {
      const rows = await this.ds.query(`SELECT version FROM ops.contract WHERE name = 'expertise'`);
      return Number(rows[0]?.version ?? 0) >= 1;
    } catch {
      return false;
    }
  }

  /** The VIN's current check: running or finished, never one that ended in error. */
  async current(vin: string): Promise<CheckRow | null> {
    const rows = await this.ds.query(
      `SELECT ${SELECT} FROM ops.expertise_check WHERE vin = $1 AND status <> 'error' ORDER BY id DESC LIMIT 1`,
      [vin],
    );
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** A new check, or null when another request created the VIN's check first (the caller then reads that one). */
  async create(c: {
    vin: string;
    userId: number;
    email: string;
    model: string;
    promptSha: string;
    previousId?: number | null;
  }): Promise<CheckRow | null> {
    try {
      const rows = await this.ds.query(
        `INSERT INTO ops.expertise_check (vin, requested_by, requested_email, model, prompt_sha, previous_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${SELECT}`,
        [c.vin, c.userId, c.email, c.model, c.promptSha, c.previousId ?? null],
      );
      return toRow(rows[0]);
    } catch (e) {
      if ((e as { code?: string })?.code === UNIQUE_VIOLATION) return null;
      throw e;
    }
  }

  async get(id: number): Promise<CheckRow | null> {
    const rows = await this.ds.query(`SELECT ${SELECT} FROM ops.expertise_check WHERE id = $1`, [id]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  async update(id: number, patch: Partial<CheckRow>): Promise<void> {
    const sets: string[] = [];
    const args: unknown[] = [id];
    for (const [k, v] of Object.entries(patch)) {
      const col = COLUMNS[k];
      if (!col) throw new Error(`expertise store: column ${k} cannot be updated`);
      args.push(JSON_COLUMNS.has(col) && v !== null ? JSON.stringify(v) : v);
      sets.push(`${col} = $${args.length}${JSON_COLUMNS.has(col) ? '::jsonb' : ''}`);
    }
    if (!sets.length) return;
    await this.ds.query(`UPDATE ops.expertise_check SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, args);
  }

  /** The VIN's running check, if one is running. */
  async running(vin: string): Promise<CheckRow | null> {
    const rows = await this.ds.query(
      `SELECT ${SELECT} FROM ops.expertise_check WHERE vin = $1 AND status IN ('collecting', 'assessing', 'photos') ORDER BY id DESC LIMIT 1`,
      [vin],
    );
    return rows[0] ? toRow(rows[0]) : null;
  }

  /** Checks a process restart may have left half-way. */
  async open(): Promise<CheckRow[]> {
    const rows = await this.ds.query(
      `SELECT ${SELECT} FROM ops.expertise_check WHERE status IN ('collecting', 'assessing', 'photos') ORDER BY id`,
    );
    return rows.map(toRow);
  }

  async touchView(userId: number, checkId: number): Promise<void> {
    await this.ds.query(
      `INSERT INTO ops.expertise_view (user_id, check_id) VALUES ($1, $2)
       ON CONFLICT (user_id, check_id) DO UPDATE SET last_at = now()`,
      [userId, checkId],
    );
  }

  /** The user's searches, newest first, one row per VIN (the newest check of it). */
  async history(userId: number, limit: number, q?: string, offset = 0): Promise<HistoryRow[]> {
    const args: unknown[] = [userId, limit, offset];
    let filter = '';
    if (q) {
      args.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
      filter = `AND (c.vin ILIKE $4 OR c.vehicle ILIKE $4)`;
    }
    const rows = await this.ds.query(
      `SELECT * FROM (
         SELECT DISTINCT ON (c.vin) c.id, c.vin, c.status, c.error_code, c.vehicle, c.guarantee, c.damage, c.photo_urls->>0 AS thumb, v.last_at,
                EXISTS (SELECT 1 FROM ops.expertise_feedback f WHERE f.check_id = c.id AND f.user_id = v.user_id) AS feedback_sent
           FROM ops.expertise_view v JOIN ops.expertise_check c ON c.id = v.check_id
          WHERE v.user_id = $1 ${filter}
          ORDER BY c.vin, c.id DESC
       ) h ORDER BY h.last_at DESC LIMIT $2 OFFSET $3`,
      args,
    );
    return rows.map((r: Record<string, any>) => ({
      id: Number(r.id),
      vin: r.vin,
      status: r.status,
      errorCode: r.error_code ?? null,
      vehicle: r.vehicle ?? null,
      thumb: r.thumb ?? null,
      guarantee: r.guarantee ?? null,
      damage: r.damage ?? null,
      lastAt: r.last_at,
      feedbackSent: r.feedback_sent === true,
    }));
  }

  /** Each source's two answers as the check saved them when its collection finished. Empty for a check before 0402. */
  async sourceRuns(checkIds: number[]): Promise<Map<number, SourceOutcome[]>> {
    const out = new Map<number, SourceOutcome[]>();
    if (!checkIds.length) return out;
    const rows = await this.ds.query(
      `SELECT check_id, source, asked, check_ok, car, reason, detail, at FROM ops.expertise_source_run
        WHERE check_id = ANY($1::bigint[])`,
      [checkIds],
    );
    for (const r of rows as Record<string, any>[]) {
      const id = Number(r.check_id);
      const list = out.get(id) ?? [];
      list.push({
        source: r.source as SourceKey,
        check: r.check_ok ? 'ok' : 'failed',
        car: r.car ?? null,
        reason: (r.reason as FailReason) ?? null,
        detail: r.detail ?? null,
        asked: r.asked === true,
        at: r.at ?? null,
      });
      out.set(id, list);
    }
    return out;
  }

  /** Saves a finished collection's answers, once per check (a second write replaces the first). */
  async saveSourceRuns(checkId: number, outcomes: SourceOutcome[]): Promise<void> {
    const done = outcomes.filter((o) => o.check !== 'waiting');
    if (!done.length) return;
    const args: unknown[] = [checkId];
    const values = done.map((o) => {
      const okd = o.check === 'ok';
      args.push(o.source, o.asked, okd, okd ? o.car : null, okd ? null : o.reason ?? 'other', o.detail ? o.detail.slice(0, 1000) : null, o.at);
      const n = args.length;
      return `($1, $${n - 6}, $${n - 5}, $${n - 4}, $${n - 3}, $${n - 2}, $${n - 1}, $${n})`;
    });
    await this.ds.query(
      `INSERT INTO ops.expertise_source_run (check_id, source, asked, check_ok, car, reason, detail, at) VALUES ${values.join(', ')}
       ON CONFLICT (check_id, source) DO UPDATE
          SET asked = EXCLUDED.asked, check_ok = EXCLUDED.check_ok, car = EXCLUDED.car, reason = EXCLUDED.reason,
              detail = EXCLUDED.detail, at = EXCLUDED.at, saved_at = now()`,
      args,
    );
  }

  /** Every check of a VIN, newest first: the car's run history. */
  async runsForVin(vin: string, limit = 30): Promise<RunRow[]> {
    const rows = await this.ds.query(
      `SELECT id, status, error_code, requested_email, created_at, finished_at, previous_id, answer_from,
              guarantee IS NOT NULL AS has_answer
         FROM ops.expertise_check WHERE vin = $1 ORDER BY id DESC LIMIT $2`,
      [vin, limit],
    );
    return (rows as Record<string, any>[]).map((r) => ({
      id: Number(r.id),
      status: r.status,
      errorCode: r.error_code ?? null,
      requestedEmail: r.requested_email,
      createdAt: r.created_at,
      finishedAt: r.finished_at ?? null,
      hasAnswer: r.has_answer === true,
      answerFrom: r.answer_from == null ? null : Number(r.answer_from),
      previousId: r.previous_id == null ? null : Number(r.previous_id),
    }));
  }

  /** What the platform holds about a VIN, newest row of each kind (see expertise.sources.ts). Read only. */
  async evidence(vin: string): Promise<Evidence> {
    const one = async (sql: string) => ((await this.ds.query(sql, [vin])) as Record<string, any>[])[0] ?? null;
    const [api, nhtsa, carfax, rec, job, gathering] = await Promise.all([
      one(`SELECT record_count, fetched_at FROM apiauctions_records WHERE vin = $1 ORDER BY fetched_at DESC, id DESC LIMIT 1`),
      one(`SELECT raw->>'Make' AS make, fetched_at FROM nhtsa_decodes WHERE vin = $1 ORDER BY fetched_at DESC, id DESC LIMIT 1`),
      // a report on file wins over a later failed attempt (the collection does not ask again once one is held)
      one(`SELECT status, message, fetched_at FROM carfax_reports WHERE vin = $1
            ORDER BY (status = 'Success') DESC, fetched_at DESC, id DESC LIMIT 1`),
      one(`SELECT fetched_at FROM autohelperbot_records WHERE vin = $1 ORDER BY fetched_at DESC, id DESC LIMIT 1`),
      one(`SELECT status, message, result->>'found' AS found, COALESCE(finished_at, created_at) AS at FROM scrape_jobs
            WHERE source = 'autohelperbot' AND args->>'vin' = $1 AND status IN ('success', 'error', 'cancelled')
            ORDER BY id DESC LIMIT 1`),
      this.ds.query(
        `SELECT DISTINCT ON (source) source, status, last_error, created_at, finished_at FROM gathering_jobs
          WHERE vin = $1 ORDER BY source, id DESC`,
        [vin],
      ) as Promise<Record<string, any>[]>,
    ]);
    const found = job?.found === 'false' ? false : job?.found === 'true' ? true : null;
    const ev: Evidence = {
      apiauctions: api ? { recordCount: Number(api.record_count ?? 0), at: api.fetched_at } : null,
      nhtsa: nhtsa ? { make: nhtsa.make ?? null, at: nhtsa.fetched_at } : null,
      carfax: carfax ? { status: carfax.status, message: carfax.message ?? null, at: carfax.fetched_at } : null,
      ahbRecord: rec ? { at: rec.fetched_at } : null,
      ahbJob: job ? { status: job.status, message: job.message ?? null, found, at: job.at } : null,
      gathering: {},
    };
    for (const g of gathering) {
      ev.gathering[g.source as SourceKey] = {
        status: g.status,
        lastError: g.last_error ?? null,
        createdAt: g.created_at,
        finishedAt: g.finished_at ?? null,
      };
    }
    return ev;
  }

  async feedback(checkId: number, userId: number): Promise<WrongItem[] | null> {
    const rows = await this.ds.query(
      `SELECT wrong FROM ops.expertise_feedback WHERE check_id = $1 AND user_id = $2`,
      [checkId, userId],
    );
    return rows[0] ? (rows[0].wrong as WrongItem[]) : null;
  }

  async saveFeedback(checkId: number, userId: number, email: string, wrong: WrongItem[]): Promise<void> {
    const result = await this.ds.query(
      `INSERT INTO ops.expertise_feedback (check_id, user_id, user_email, wrong) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (check_id, user_id) DO UPDATE SET wrong = EXCLUDED.wrong, user_email = EXCLUDED.user_email, updated_at = now()
       RETURNING check_id`,
      [checkId, userId, email, JSON.stringify(wrong)],
    );
    if (!rowsOf(result).length) throw new Error('expertise store: the feedback was not saved');
  }
}
