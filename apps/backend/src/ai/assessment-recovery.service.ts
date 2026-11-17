import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiAssessment } from '../entities/ai-assessment.entity';
import { LeaderService } from '../common/leader.service';

export interface RecoveredAssessment {
  id: number;
  vin: string;
  /** the guarantee verdict had already been produced (and paid for) before the run stopped */
  hadVerdict: boolean;
}

/**
 * The recovery sweep for AI assessments left 'running'.
 *
 * An assessment runs detached inside the API process (assessment.service.ts). If that process stops (a deploy, a crash, the
 * host restarting) the row stays 'running' for ever, and because the database allows one running assessment per VIN
 * (ux_ai_assessments_live_vin), the VIN can never be assessed again and the UI polls a run that does not exist.
 *
 * What the sweep does to such a row: status 'error', finished_at set, the step that was running marked skipped, the cost of the
 * passes that DID finish (their spend events) written to the row, and a message that says what happened. What it never does:
 * call the model. It has no dependency on the Claude client, so it cannot spend money. A row that already holds a verdict stays
 * 'error' with that verdict (assessment.service.start() refuses to re-run it: the decision exists, re-running would buy both
 * passes again); a row without one can be started again.
 *
 * Which rows: 'running' for longer than AI_ASSESSMENT_STALE_MINUTES (default 20; a full evaluation takes a few minutes). The
 * age is how a replica tells "the run of a process that is gone" from "the run of my neighbour": there is no owner column, and
 * a row older than the longest real run cannot belong to a live process of this code.
 *
 * When: once at start-up of an instance that is allowed to schedule, and then every 5 minutes by the scheduler leader
 * (SchedulerService calls sweep()). The statement is a conditional UPDATE, so two replicas sweeping at once is harmless.
 */
@Injectable()
export class AssessmentRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger('AiRecovery');

  constructor(
    @InjectRepository(AiAssessment) private readonly repo: Repository<AiAssessment>,
    private readonly config: ConfigService,
    private readonly leader: LeaderService,
  ) {}

  get staleMinutes(): number {
    const v = Number(this.config.get('AI_ASSESSMENT_STALE_MINUTES', 20));
    return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 20;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.leader.isScheduler) return;
    try {
      await this.sweep();
    } catch (e) {
      // never stop the API from starting because of a sweep
      this.logger.error(`start-up sweep failed: ${(e as Error).message}`);
    }
  }

  /** One pass. `minAgeMinutes` overrides AI_ASSESSMENT_STALE_MINUTES (the tests). Returns what it recovered. */
  async sweep(minAgeMinutes: number = this.staleMinutes): Promise<RecoveredAssessment[]> {
    const rows: Array<{ id: number; vin: string; had_verdict: boolean }> = await this.repo.query(
      `WITH stuck AS (
         SELECT a.id, a.vin, a.steps, (a.guarantee IS NOT NULL) AS had_verdict
           FROM ai_assessments a
          WHERE a.status = 'running' AND a.created_at < localtimestamp - make_interval(mins => $1)
          ORDER BY a.id
            FOR UPDATE SKIP LOCKED),
       done AS (
         UPDATE ai_assessments a
            SET status = 'error',
                finished_at = now(),
                cost_cents = GREATEST(a.cost_cents, COALESCE((SELECT sum(s.cost_cents)::int FROM spend_events s
                                                               WHERE s.source = 'ai_assessment' AND s.vin = a.vin AND s.created_at >= a.created_at), 0)),
                steps = (SELECT COALESCE(jsonb_agg(CASE WHEN e.value ->> 'state' = 'running'
                                                        THEN e.value || jsonb_build_object('state', 'skipped', 'detail', 'interrupted: the server stopped')
                                                        ELSE e.value END ORDER BY e.ord), '[]'::jsonb)
                           FROM jsonb_array_elements(COALESCE(stuck_row.steps, '[]'::jsonb)) WITH ORDINALITY AS e(value, ord)),
                error = CASE WHEN stuck_row.had_verdict
                             THEN 'Interrupted: the server stopped or restarted while this assessment was running. The guarantee verdict was saved; the damage analysis did not finish and is not re-run (a VIN is assessed once). No new paid call was made.'
                             ELSE 'Interrupted: the server stopped or restarted while this assessment was running, before it reached a verdict. No new paid call was made; it can be started again.' END
           FROM stuck stuck_row
          WHERE a.id = stuck_row.id AND a.status = 'running'
         RETURNING a.id, a.vin, stuck_row.had_verdict)
       SELECT id, vin, had_verdict FROM done ORDER BY id`,
      [minAgeMinutes],
    );
    const out = rows.map((r) => ({ id: Number(r.id), vin: r.vin, hadVerdict: r.had_verdict === true }));
    for (const r of out) {
      this.logger.warn(`assessment #${r.id} (${r.vin}) was left running by a stopped process: marked as error${r.hadVerdict ? ' (verdict kept)' : ''}, no model call made`);
    }
    return out;
  }
}
