import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { SettingsService } from '../settings/settings.service';
import { latestSlot, parseCron } from './cron';
import { DemoHoldService } from './demo-hold.service';
import { ParsedPipelines, parsePipeline, parsePipelines, PipelineDef, planRun, StepState, StepStatus } from './pipeline';

export const PIPELINES_KEY = 'pipelines';
const RESULT_KEEP_BYTES = 8192;

export interface TickReport {
  pipelinesSeen: number;
  definitionErrors: string[];
  runsStarted: Array<{ pipeline: string; runId: number; key: string }>;
  runsSkipped: Array<{ pipeline: string; key: string; reason: string }>;
  runsAdvanced: number;
  stepsEnqueued: number;
}

interface RunRow {
  id: string;
  pipeline: string;
  run_key: string;
  definition: unknown;
  started_at: Date | null;
}
interface StepRow {
  step: string;
  status: StepStatus;
  job_id: string | null;
  result: unknown;
}
interface JobRow {
  id: string;
  status: string;
  attempts: number;
  error: string | null;
  result: unknown;
}

/**
 * The DAG runner. It owns two things: starting runs (a scheduled slot, or by hand) and moving a run forward (enqueue the steps
 * that are ready, record how the jobs ended, skip what can no longer run, finish the run). planRun() in pipeline.ts decides;
 * this class reads and writes ops.pipeline_run, ops.pipeline_step and ops.job around it.
 *
 * Only the scheduler leader calls it. Two guards make a second caller harmless anyway: (pipeline, run_key) is unique, so a
 * slot starts one run; and each run is advanced under `SELECT ... FOR UPDATE SKIP LOCKED` inside one transaction, in which the
 * jobs are enqueued with the dedupe key pipeline:<run id>:<step>, so a step is never queued twice.
 */
@Injectable()
export class PipelineRunnerService {
  private readonly logger = new Logger('Pipelines');

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly hold: DemoHoldService,
  ) {}

  async definitions(): Promise<ParsedPipelines> {
    return parsePipelines(await this.settings.getRaw(PIPELINES_KEY));
  }

  // ---------------------------------------------------------------- starting runs

  /** Insert a run and its steps. created = false when the slot already has a run. */
  private async insertRun(
    def: PipelineDef,
    runKey: string,
    trigger: 'schedule' | 'manual',
    scheduledFor: Date | null,
    requestedBy: string | null,
    status: 'running' | 'skipped',
    note: string | null,
  ): Promise<{ id: number; created: boolean }> {
    return this.dataSource.transaction(async (em) => {
      const rows: Array<{ id: string }> = await em.query(
        `INSERT INTO ops.pipeline_run (pipeline, run_key, trigger, status, scheduled_for, requested_by, definition, note, started_at, finished_at)
         VALUES ($1, $2, $3, $4::text, $5, $6, $7::jsonb, $8, CASE WHEN $4::text = 'running' THEN now() END, CASE WHEN $4::text = 'running' THEN NULL ELSE now() END)
         ON CONFLICT (pipeline, run_key) DO NOTHING
         RETURNING id`,
        [def.name, runKey, trigger, status, scheduledFor, requestedBy, JSON.stringify(def), note],
      );
      if (!rows.length) {
        const ex: Array<{ id: string }> = await em.query('SELECT id FROM ops.pipeline_run WHERE pipeline = $1 AND run_key = $2', [def.name, runKey]);
        return { id: Number(ex[0].id), created: false };
      }
      const id = Number(rows[0].id);
      if (status === 'running') {
        for (const s of def.steps) {
          await em.query(
            'INSERT INTO ops.pipeline_step (run_id, step, kind, queue) VALUES ($1, $2, $3, $4)',
            [id, s.id, s.kind, s.queue],
          );
        }
      }
      return { id, created: true };
    });
  }

  private async hasRunning(em: EntityManager | DataSource, pipeline: string): Promise<boolean> {
    const r: Array<{ n: string }> = await em.query(`SELECT count(*)::text AS n FROM ops.pipeline_run WHERE pipeline = $1 AND status = 'running'`, [pipeline]);
    return Number(r[0].n) > 0;
  }

  /** Start a run by hand (the CLI). Returns null when the pipeline is unknown or already running. */
  async startManual(name: string, requestedBy: string): Promise<{ id: number; created: boolean } | { error: string }> {
    const { pipelines, errors } = await this.definitions();
    const def = pipelines[name];
    if (!def) {
      const why = errors.find((e) => e.startsWith(`pipeline ${name}:`));
      return { error: why ?? `no pipeline named "${name}" (known: ${Object.keys(pipelines).join(', ') || 'none'})` };
    }
    if (await this.hasRunning(this.dataSource, name)) return { error: `a run of ${name} is still running` };
    const key = `manual:${new Date().toISOString()}:${randomBytes(2).toString('hex')}`;
    return this.insertRun(def, key, 'manual', new Date(), requestedBy, 'running', null);
  }

  /** Create the runs that are due now: a scheduled slot that has no run yet. */
  private async startDue(now: Date, report: TickReport): Promise<void> {
    const { pipelines, errors } = await this.definitions();
    report.pipelinesSeen = Object.keys(pipelines).length;
    report.definitionErrors = errors;
    const hold = await this.hold.get(now);
    for (const def of Object.values(pipelines)) {
      if (!def.enabled || !def.schedule) continue;
      const spec = parseCron(def.schedule);
      const slot = latestSlot(spec, def.timezone, now, def.catchUpMinutes);
      if (!slot) continue;
      const exists: Array<{ id: string }> = await this.dataSource.query('SELECT id FROM ops.pipeline_run WHERE pipeline = $1 AND run_key = $2', [def.name, slot.key]);
      if (exists.length) continue;
      let status: 'running' | 'skipped' = 'running';
      let note: string | null = null;
      if (hold.active && def.holdable) {
        status = 'skipped';
        note = 'demo_hold';
      } else if (await this.hasRunning(this.dataSource, def.name)) {
        status = 'skipped';
        note = 'previous_run_still_running';
      }
      const r = await this.insertRun(def, slot.key, 'schedule', slot.at, 'scheduler', status, note);
      if (!r.created) continue; // another scheduler won the slot
      if (status === 'running') {
        report.runsStarted.push({ pipeline: def.name, runId: r.id, key: slot.key });
        this.logger.log(`pipeline ${def.name}: run #${r.id} started for slot ${slot.key} (${def.timezone})`);
      } else {
        report.runsSkipped.push({ pipeline: def.name, key: slot.key, reason: note as string });
        this.logger.warn(`pipeline ${def.name}: slot ${slot.key} not started (${note})`);
      }
    }
  }

  // ---------------------------------------------------------------- moving runs forward

  /** Advance every running run once. Returns how many runs changed and how many step jobs were enqueued. */
  async advanceAll(now: Date, report?: TickReport): Promise<{ runs: number; enqueued: number }> {
    const running: Array<{ id: string }> = await this.dataSource.query(`SELECT id FROM ops.pipeline_run WHERE status = 'running' ORDER BY id`);
    let runs = 0;
    let enqueued = 0;
    for (const r of running) {
      try {
        const out = await this.advance(Number(r.id), now);
        if (out.changed) runs++;
        enqueued += out.enqueued;
      } catch (e) {
        this.logger.error(`pipeline run #${r.id}: advance failed: ${(e as Error).message}`);
      }
    }
    if (report) {
      report.runsAdvanced += runs;
      report.stepsEnqueued += enqueued;
    }
    return { runs, enqueued };
  }

  async advance(runId: number, now: Date): Promise<{ changed: boolean; enqueued: number }> {
    const hold = await this.hold.get(now);
    return this.dataSource.transaction(async (em) => {
      const runs: RunRow[] = await em.query(
        `SELECT id::text, pipeline, run_key, definition, started_at FROM ops.pipeline_run WHERE id = $1 AND status = 'running' FOR UPDATE SKIP LOCKED`,
        [runId],
      );
      if (!runs.length) return { changed: false, enqueued: 0 };
      const run = runs[0];
      let def: PipelineDef;
      try {
        def = parsePipeline(run.pipeline, run.definition);
      } catch (e) {
        await em.query(`UPDATE ops.pipeline_run SET status = 'failed', finished_at = now(), note = $2 WHERE id = $1`, [runId, `definition no longer valid: ${(e as Error).message}`.slice(0, 500)]);
        return { changed: true, enqueued: 0 };
      }
      const steps: StepRow[] = await em.query('SELECT step, status, job_id::text AS job_id, result FROM ops.pipeline_step WHERE run_id = $1', [runId]);
      let changed = false;

      // 1  how did the jobs of the queued and running steps end?
      const jobIds = steps.filter((s) => s.job_id && (s.status === 'queued' || s.status === 'running')).map((s) => s.job_id as string);
      const jobs = new Map<string, JobRow>();
      if (jobIds.length) {
        const rows: JobRow[] = await em.query('SELECT id::text, status, attempts, error, result FROM ops.job WHERE id = ANY($1::bigint[])', [jobIds]);
        for (const j of rows) jobs.set(j.id, j);
      }
      const states: Record<string, StepState> = {};
      for (const s of steps) {
        let status = s.status;
        let result: unknown = s.result ?? undefined;
        if (s.job_id && (s.status === 'queued' || s.status === 'running')) {
          const j = jobs.get(s.job_id);
          if (!j) {
            status = 'failed';
            await em.query(`UPDATE ops.pipeline_step SET status = 'failed', error = 'job_missing: the job row is gone', finished_at = now() WHERE run_id = $1 AND step = $2`, [runId, s.step]);
            changed = true;
          } else {
            const next: StepStatus = j.status === 'queued' ? 'queued' : j.status === 'running' ? 'running'
              : j.status === 'succeeded' ? 'succeeded' : j.status === 'cancelled' ? 'cancelled' : 'failed';
            if (next !== s.status) {
              changed = true;
              if (next === 'running' || next === 'queued') {
                await em.query(`UPDATE ops.pipeline_step SET status = $3, attempts = $4, started_at = coalesce(started_at, CASE WHEN $3 = 'running' THEN now() END) WHERE run_id = $1 AND step = $2`, [runId, s.step, next, j.attempts]);
              } else {
                const keep = JSON.stringify(j.result ?? null);
                await em.query(
                  `UPDATE ops.pipeline_step SET status = $3, attempts = $4, error = $5, result = $6::jsonb, finished_at = now(), started_at = coalesce(started_at, now()) WHERE run_id = $1 AND step = $2`,
                  [runId, s.step, next, j.attempts, next === 'succeeded' ? null : (j.error ?? '').slice(0, 1000),
                    keep.length <= RESULT_KEEP_BYTES ? keep : JSON.stringify({ truncated: true, bytes: keep.length })],
                );
              }
            }
            status = next;
            result = j.result ?? undefined;
          }
        }
        states[s.step] = { status, result };
      }

      // 2  a run that outlived its budget is cancelled
      const startedMs = run.started_at ? new Date(run.started_at).getTime() : now.getTime();
      if (now.getTime() - startedMs > def.maxRunMinutes * 60_000) {
        for (const s of steps) {
          const st = states[s.step].status;
          if ((st === 'queued' || st === 'running') && s.job_id) {
            await em.query('SELECT ops.cancel($1::bigint, $2)', [s.job_id, 'cancelled_by_admin: the pipeline run ran past its time budget']);
            await em.query(`UPDATE ops.pipeline_step SET status = 'cancelled', finished_at = now(), error = 'run_timeout' WHERE run_id = $1 AND step = $2`, [runId, s.step]);
          } else if (st === 'pending') {
            await em.query(`UPDATE ops.pipeline_step SET status = 'skipped', skipped_reason = 'run_timeout', finished_at = now() WHERE run_id = $1 AND step = $2`, [runId, s.step]);
          }
        }
        await em.query(`UPDATE ops.pipeline_run SET status = 'failed', finished_at = now(), note = $2 WHERE id = $1`, [runId, `timed out after ${def.maxRunMinutes} minutes`]);
        this.logger.error(`pipeline ${run.pipeline}: run #${runId} timed out after ${def.maxRunMinutes} minutes`);
        return { changed: true, enqueued: 0 };
      }

      // 3  what can happen now?
      const held = hold.active && def.holdable;
      const plan = planRun(def, states, held);
      for (const s of plan.skip) {
        await em.query(`UPDATE ops.pipeline_step SET status = 'skipped', skipped_reason = $3, finished_at = now() WHERE run_id = $1 AND step = $2`, [runId, s.step, s.reason]);
        changed = true;
      }
      let enqueued = 0;
      for (const id of plan.enqueue) {
        const d = def.steps.find((x) => x.id === id) as PipelineDef['steps'][number];
        const payload = { ...d.payload, pipeline: { name: run.pipeline, run_id: Number(run.id), step: id } };
        const r: Array<{ job_id: string; created: boolean }> = await em.query(
          'SELECT job_id::text AS job_id, created FROM ops.enqueue($1, $2, $3::jsonb, $4, $5::text[], $6, $7, NULL, $8, NULL)',
          [d.kind, d.queue, JSON.stringify(payload), `pipeline:${runId}:${id}`, d.capabilities, d.priority, d.maxAttempts, 'scheduler'],
        );
        await em.query(`UPDATE ops.pipeline_step SET status = 'queued', job_id = $3, queued_at = now() WHERE run_id = $1 AND step = $2`, [runId, id, r[0].job_id]);
        enqueued++;
        changed = true;
        this.logger.log(`pipeline ${run.pipeline}: run #${runId} step ${id} queued as job j${r[0].job_id} (${d.queue})`);
      }
      if (plan.held.length && !changed) this.logger.debug(`pipeline ${run.pipeline}: run #${runId} waits on the demo hold (${plan.held.join(', ')})`);
      if (plan.run) {
        await em.query(`UPDATE ops.pipeline_run SET status = $2, finished_at = now() WHERE id = $1`, [runId, plan.run]);
        this.logger.log(`pipeline ${run.pipeline}: run #${runId} ${plan.run}`);
        changed = true;
      }
      return { changed, enqueued };
    });
  }

  // ---------------------------------------------------------------- the tick

  /** Start due runs, then advance the running ones. */
  async tick(now: Date): Promise<TickReport> {
    const report: TickReport = { pipelinesSeen: 0, definitionErrors: [], runsStarted: [], runsSkipped: [], runsAdvanced: 0, stepsEnqueued: 0 };
    await this.startDue(now, report);
    await this.advanceAll(now, report);
    return report;
  }
}
