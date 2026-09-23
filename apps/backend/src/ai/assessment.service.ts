import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type Anthropic from '@anthropic-ai/sdk';
import { AiAssessment, AssessmentStep } from '../entities/ai-assessment.entity';
import { SettingsService } from '../settings/settings.service';
import { ClaudeService } from './claude.service';
import { AiMediaService } from './media.service';
import { AiProfileService, VehicleProfile } from './profile.service';
import {
  CARFAX_ABSENT,
  CARFAX_HEADER,
  CARFAX_HEADER_BARE,
  CARFAX_UNREADABLE,
  DAMAGE_SYSTEM,
  DAMAGE_TASK_TAIL,
  GUARANTEE_SYSTEM,
  GUARANTEE_TASK,
  PROFILE_HEADER,
  PROMPT_SHA,
  PROMPT_VERSION,
} from './prompts';
import { DamageSchema, GuaranteeSchema } from './schemas';
import { AiTranslationService } from './translation.service';
import { AiReadinessService } from './readiness.service';

type Step = AssessmentStep;

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = '23505';

/**
 * Orchestrates one AI evaluation: gather → guarantee → photos → damage.
 *
 * Runs detached from the request because a full evaluation takes minutes. The
 * row is created immediately with status 'running' and the UI polls it, which
 * also means a browser refresh never loses an in-flight run.
 */
@Injectable()
export class AiAssessmentService {
  private readonly logger = new Logger(AiAssessmentService.name);

  constructor(
    @InjectRepository(AiAssessment) private repo: Repository<AiAssessment>,
    private readonly profiles: AiProfileService,
    private readonly claude: ClaudeService,
    private readonly media: AiMediaService,
    private readonly settings: SettingsService,
    private readonly translations: AiTranslationService,
    private readonly readiness: AiReadinessService,
  ) {}

  isConfigured(): boolean {
    return this.claude.isConfigured();
  }

  /**
   * A VIN is assessed once. A second request is either the same run coming back
   * (a double-click, a reopened drawer) or a request to spend the money again —
   * the first is answered with the live row, the second is refused. Only an
   * attempt that produced no verdict at all can be retried.
   */
  async start(vinRaw: string, requestedBy?: string): Promise<AiAssessment> {
    const vin = vinRaw.trim().toUpperCase();

    // Collection first. The assessment is bought once and never re-run, so
    // spending it on a VIN nobody finished looking up would permanently record
    // a decision made on data we could trivially have had. Checked before the
    // live-row lookup so a half-collected VIN can never start a run at all.
    const ready = await this.readiness.forVin(vin);
    if (!ready.ready) throw new BadRequestException(this.readiness.blockedMessage(ready));

    const live = await this.repo.findOne({
      where: { vin, status: 'running' },
      order: { id: 'DESC' },
    });
    if (live) return live;

    const settled = await this.repo.findOne({
      where: { vin, status: 'done' },
      order: { id: 'DESC' },
    });
    if (settled) {
      throw new ConflictException(
        `${vin} was already assessed on ` +
          `${settled.finishedAt?.toISOString().slice(0, 10) ?? 'an earlier date'} ` +
          `(assessment #${settled.id}). Assessments are immutable and run once per VIN.`,
      );
    }

    // An errored run that still reached a verdict counts: the decision exists,
    // only the damage half is missing. Re-running would re-buy the whole thing.
    const partial = await this.repo.findOne({
      where: { vin, status: 'error' },
      order: { id: 'DESC' },
    });
    if (partial?.verdict) {
      throw new ConflictException(
        `${vin} already has a verdict from assessment #${partial.id}, which ` +
          `stopped before the damage pass. Re-running would re-buy both passes.`,
      );
    }

    let row: AiAssessment;
    try {
      row = await this.repo.save(
        this.repo.create({
          vin,
          status: 'running',
          steps: [],
          requestedBy: requestedBy ?? null,
          model: this.claude.model,
          promptVersion: PROMPT_VERSION,
          promptSha: PROMPT_SHA,
        }),
      );
    } catch (e) {
      // ux_ai_assessments_live_vin: a concurrent request won the race. Hand
      // back its run rather than reporting a failure the caller cannot act on.
      if ((e as { code?: string })?.code === UNIQUE_VIOLATION) {
        const raced = await this.repo.findOne({
          where: { vin, status: 'running' },
          order: { id: 'DESC' },
        });
        if (raced) return raced;
      }
      throw e;
    }
    // Detached on purpose — the caller gets an id, not a two-minute wait.
    void this.run(row.id, vin, requestedBy).catch((e) => {
      this.logger.error(`assessment #${row.id} crashed: ${e?.message ?? e}`);
    });
    return row;
  }

  get(id: number): Promise<AiAssessment | null> {
    return this.repo.findOneBy({ id });
  }

  history(vin?: string, limit = 50): Promise<AiAssessment[]> {
    return this.repo.find({
      where: vin ? { vin: vin.trim().toUpperCase() } : {},
      order: { id: 'DESC' },
      take: Math.min(limit, 200),
    });
  }

  async latestFor(vin: string): Promise<AiAssessment | null> {
    return this.repo.findOne({
      where: { vin: vin.trim().toUpperCase(), status: 'done' },
      order: { id: 'DESC' },
    });
  }

  // ------------------------------------------------------------------ run

  /**
   * TypeORM's update() types jsonb columns as deep-partial, which rejects the
   * concrete arrays and objects we store. The cast is confined to this one
   * helper so callers stay fully typed.
   */
  private async patch(id: number, patch: Partial<AiAssessment>): Promise<void> {
    await this.repo.update({ id }, patch as Record<string, unknown>);
  }

  private async setSteps(id: number, steps: Step[]): Promise<void> {
    await this.patch(id, { steps });
  }

  private async run(id: number, vin: string, requestedBy?: string): Promise<void> {
    const steps: Step[] = [];
    const push = async (label: string, detail: string, state: Step['state'] = 'done') => {
      steps.push({ label, detail, state });
      await this.setSteps(id, steps);
    };
    const finish = async (detail: string, state: Step['state'] = 'done') => {
      steps[steps.length - 1] = { ...steps[steps.length - 1], detail, state };
      await this.setSteps(id, steps);
    };

    let inTok = 0;
    let outTok = 0;
    let cents = 0;

    try {
      const profile = await this.profiles.gather(vin);
      if (!profile.hasAnySource) {
        await this.patch(id, {
          status: 'error',
          error: 'No data held for this VIN. Collect it first, then re-run.',
          finishedAt: new Date(),
        });
        return;
      }
      await this.patch(id, { vehicle: profile.name, coverage: profile.coverage });
      await push('Sources gathered', profile.coverage);

      // --- guarantee -----------------------------------------------------
      await push('Guarantee assessment', `${this.claude.model}, effort ${this.claude.effort}`, 'running');
      await this.settings.assertWithinCap('ai_assessment', requestedBy);
      const g = await this.claude.parse(
        'guarantee',
        GUARANTEE_SYSTEM,
        this.guaranteeContent(profile),
        GuaranteeSchema,
      );
      inTok += g.usage.inputTokens;
      outTok += g.usage.outputTokens;
      cents += g.usage.costCents;
      await this.settings.recordSpend('ai_assessment', vin, g.usage.costCents, requestedBy);
      await finish(g.data.verdict);
      await this.patch(id, {
        guarantee: g.data as unknown as Record<string, unknown>,
        verdict: g.data.verdict,
        reasonCodes: g.data.reason_codes,
        dollConfidence: g.data.doll_confidence,
      });

      // --- photos --------------------------------------------------------
      await push('Photos', 'downloading', 'running');
      const photos = await this.media.fetchPhotos(profile.photoUrls);
      await finish(
        `${photos.blocks.length} usable` +
          (photos.notes.length ? ` · ${photos.notes.join('; ')}` : ''),
        photos.blocks.length ? 'done' : 'skipped',
      );
      await this.patch(id, { photoUrls: photos.used });

      // --- damage --------------------------------------------------------
      if (photos.blocks.length) {
        await push('Damage analysis', 'effort max', 'running');
        await this.settings.assertWithinCap('ai_assessment', requestedBy);
        const d = await this.claude.parse(
          'damage',
          DAMAGE_SYSTEM,
          this.damageContent(profile, photos.blocks),
          DamageSchema,
          // Being wrong here has a downstream cost, so spend more thinking.
          // 16k truncated mid-object on a real 8-photo run at this effort.
          { effort: 'max', maxTokens: 32000 },
        );
        inTok += d.usage.inputTokens;
        outTok += d.usage.outputTokens;
        cents += d.usage.costCents;
        await this.settings.recordSpend('ai_assessment', vin, d.usage.costCents, requestedBy);
        await finish(
          `${d.data.findings.length} finding(s), ` +
            `${d.data.restoration_signs.length} restoration sign(s)`,
        );
        await this.patch(id, { damage: d.data as unknown as Record<string, unknown> });
      } else {
        await push('Damage analysis', 'skipped — no usable photos', 'skipped');
      }

      await this.patch(id, {
        status: 'done',
        inputTokens: inTok,
        outputTokens: outTok,
        costCents: cents,
        finishedAt: new Date(),
      });
      this.logger.log(`assessment #${id} (${vin}) done — ${cents}¢`);

      // --- georgian ------------------------------------------------------
      // After the row is marked done, not before. A measured translation of a
      // sixteen-finding report took seven and a half minutes; blocking on that
      // would have roughly doubled a run the user is watching, to produce a
      // rendering they may not even switch to. The report modal polls for it
      // and offers a button, so it arrives on its own.
      //
      // Its cost is booked as its own spend event and kept off this row: the
      // assessment's cost stays the cost of the two assessment passes, which is
      // the number worth comparing across cars.
      this.translations.translateInBackground(id, undefined, requestedBy);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Keep whatever completed — a damage failure should not discard a
      // guarantee verdict that already succeeded.
      await this.patch(id, {
        status: 'error',
        error: message,
        inputTokens: inTok,
        outputTokens: outTok,
        costCents: cents,
        finishedAt: new Date(),
      });
      this.logger.error(`assessment #${id} (${vin}) failed: ${message}`);
      // A verdict that survived the failure is still read at the desk, and a
      // VIN is never re-assessed — so translate what we have. Detached: this
      // path is already an error, and nothing here may throw again.
      const partial = await this.get(id);
      if (partial?.guarantee) this.translations.translateInBackground(id);
    }
  }

  private guaranteeContent(p: VehicleProfile): Anthropic.ContentBlockParam[] {
    return [
      {
        type: 'text',
        text: `${GUARANTEE_TASK}\n\n${PROFILE_HEADER}\n${this.profiles.forModel(p)}`,
      },
      {
        // Its own block, after the profile: the report is the evidence for the
        // MANY_DAMAGE_EVENTS and INSURER_THEN_DEALER criteria, and without it
        // the model can only say "unverified".
        type: 'text',
        text: p.carfaxText
          ? `${CARFAX_HEADER}\n${p.carfaxText}`
          : `${CARFAX_HEADER_BARE}\n${p.carfaxRef ? CARFAX_UNREADABLE : CARFAX_ABSENT}`,
      },
    ];
  }

  private damageContent(
    p: VehicleProfile,
    images: Anthropic.ImageBlockParam[],
  ): Anthropic.ContentBlockParam[] {
    return [
      {
        type: 'text',
        text:
          `Assess visible damage on this ${p.name} (VIN ${p.vin}).\n` +
          `Auction records list the damage as: ${p.damageRaw.join(', ') || 'not stated'}.\n` +
          `Odometer: ${p.odometerRaw ?? 'unknown'}.\n\n` +
          `${images.length} photographs follow, in order (index 0 first).`,
      },
      ...images,
      { type: 'text', text: DAMAGE_TASK_TAIL },
    ];
  }
}
