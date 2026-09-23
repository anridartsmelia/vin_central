import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { z } from 'zod';
import { AiAssessment } from '../entities/ai-assessment.entity';
import { AiTranslation } from '../entities/ai-translation.entity';
import { SettingsService } from '../settings/settings.service';
import { ClaudeService } from './claude.service';
import { PROMPT_VERSION, TRANSLATE_SHA, TRANSLATE_SYSTEM, TRANSLATE_TASK } from './prompts';
import {
  DamageTranslationSchema,
  GuaranteeTranslationSchema,
  type AssessmentTranslation,
  type DamageAssessment,
  type DamageTranslation,
  type GuaranteeAssessment,
  type GuaranteeTranslation,
} from './schemas';

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = '23505';

export const DEFAULT_LANG = 'ka';
export const DEFAULT_TRANSLATE_MODEL = 'claude-sonnet-5';

/**
 * Georgian, produced by translating the finished English report.
 *
 * A second pass rather than `_ka` fields on the assessment schema. That costs
 * one extra call, and buys three things: the assessment model stops spending
 * output tokens at assessment prices on phrasing; a poor translation can be
 * re-run for a few cents without re-buying or invalidating the decision; and
 * the Georgian is a separate artifact, so a reviewer complaining about the
 * wording is not accidentally recorded as disputing the finding.
 */
@Injectable()
export class AiTranslationService {
  private readonly logger = new Logger(AiTranslationService.name);
  readonly model: string;
  readonly effort: string;

  constructor(
    @InjectRepository(AiTranslation) private repo: Repository<AiTranslation>,
    @InjectRepository(AiAssessment) private assessments: Repository<AiAssessment>,
    private readonly claude: ClaudeService,
    private readonly settings: SettingsService,
    config: ConfigService,
  ) {
    // Sonnet, not the assessment model. Measured on a sixteen-finding report
    // (assessment #7): 6.8k in / 11.5k out either way, because that is simply
    // how much Georgian the report is — but 32c and 7m55s on Opus 5 against
    // ~13c and 6m05s on Sonnet 5, for Georgian a reader could not tell apart.
    // Set AI_TRANSLATE_MODEL to go back.
    this.model = config.get<string>('AI_TRANSLATE_MODEL', DEFAULT_TRANSLATE_MODEL);
    this.effort = config.get<string>('AI_TRANSLATE_EFFORT', 'low');
  }

  forAssessment(assessmentId: number, lang = DEFAULT_LANG): Promise<AiTranslation | null> {
    return this.repo.findOneBy({ assessmentId, lang });
  }

  /**
   * Translate an assessment, or hand back the translation that already exists.
   *
   * `force` re-runs and overwrites, which is the whole reason this lives in its
   * own table: correcting the Georgian must never look like editing the record
   * of the decision.
   */
  async ensure(
    assessmentId: number,
    lang = DEFAULT_LANG,
    force = false,
    userEmail?: string,
  ): Promise<AiTranslation> {
    const assessment = await this.assessments.findOneBy({ id: assessmentId });
    if (!assessment) throw new NotFoundException(`No assessment #${assessmentId}`);

    const existing = await this.repo.findOneBy({ assessmentId, lang });
    if (existing && !force && existing.status !== 'error') return existing;

    let row = existing;
    if (!row) {
      try {
        row = await this.repo.save(
          this.repo.create({ assessmentId, lang, status: 'running', warnings: [] }),
        );
      } catch (e) {
        // Two clicks arrived together; the index picked a winner. Return theirs.
        if ((e as { code?: string })?.code === UNIQUE_VIOLATION) {
          const raced = await this.repo.findOneBy({ assessmentId, lang });
          if (raced) return raced;
        }
        throw e;
      }
    } else {
      await this.repo.update(
        { id: row.id },
        { status: 'running', error: null, warnings: [], finishedAt: null },
      );
    }

    await this.run(row.id, assessment, lang, userEmail);
    return (await this.repo.findOneBy({ id: row.id }))!;
  }

  /**
   * Fire-and-forget, for the end of an assessment run. A translation failure
   * must never turn a paid, completed assessment into a failed one.
   */
  translateInBackground(assessmentId: number, lang = DEFAULT_LANG, userEmail?: string): void {
    void this.ensure(assessmentId, lang, false, userEmail).catch((e) => {
      this.logger.warn(
        `translation of #${assessmentId} into ${lang} failed: ${e?.message ?? e}`,
      );
    });
  }

  // ------------------------------------------------------------------ run

  private async run(id: number, a: AiAssessment, lang: string, userEmail?: string): Promise<void> {
    const guarantee = a.guarantee as unknown as GuaranteeAssessment | null;
    const damage = a.damage as unknown as DamageAssessment | null;

    if (!guarantee && !damage) {
      await this.repo.update(
        { id },
        {
          status: 'error',
          error: 'Nothing to translate — the assessment produced no output.',
          finishedAt: new Date(),
        },
      );
      return;
    }

    // Ask only for the halves that exist. A nullable branch in the schema
    // invites the model to null out the half that is present.
    const shape: Record<string, z.ZodType> = {};
    if (guarantee) shape.guarantee = GuaranteeTranslationSchema;
    if (damage) shape.damage = DamageTranslationSchema;
    const schema = z.object(shape);

    try {
      await this.settings.assertWithinCap('ai_translation', userEmail);
      const res = await this.claude.parse(
        `translate:${lang}`,
        TRANSLATE_SYSTEM,
        [
          {
            type: 'text',
            text:
              `${TRANSLATE_TASK}\n\nTarget language: ${langName(lang)}.\n\n` +
              JSON.stringify(this.translatable(guarantee, damage), null, 2),
          },
        ],
        schema,
        // No thinking: this is transcription between languages, not analysis.
        { model: this.model, effort: this.effort, maxTokens: 16000, thinking: false },
      );
      await this.settings.recordSpend('ai_translation', a.vin, res.usage.costCents, userEmail);

      const warnings: string[] = [];
      const payload: AssessmentTranslation = {};
      if (guarantee) {
        payload.guarantee = this.alignGuarantee(
          guarantee,
          (res.data as Record<string, unknown>).guarantee as GuaranteeTranslation,
          warnings,
        );
      }
      if (damage) {
        payload.damage = this.alignDamage(
          damage,
          (res.data as Record<string, unknown>).damage as DamageTranslation,
          warnings,
        );
      }
      if (warnings.length) {
        this.logger.warn(`translation #${id}: ${warnings.join(' | ')}`);
      }

      // TypeORM types jsonb columns as deep-partial, which rejects the concrete
      // object we store. The cast is confined to this one statement.
      await this.repo.update({ id }, {
        status: 'done',
        payload,
        warnings,
        model: this.model,
        promptVersion: PROMPT_VERSION,
        promptSha: TRANSLATE_SHA,
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        costCents: res.usage.costCents,
        error: null,
        finishedAt: new Date(),
      } as unknown as Record<string, unknown>);
      this.logger.log(
        `translation #${id} (assessment #${a.id} -> ${lang}) done, ${res.usage.costCents}c`,
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await this.repo.update(
        { id },
        { status: 'error', error: message, finishedAt: new Date() },
      );
      this.logger.warn(`translation #${id} failed: ${message}`);
    }
  }

  /**
   * Only the strings a reader sees. Confidences, enums, photo indices and the
   * verdict are rendered from static dictionaries in the UI — free, consistent,
   * and it removes any route by which a translator could alter a value.
   */
  private translatable(g: GuaranteeAssessment | null, d: DamageAssessment | null) {
    return {
      ...(g
        ? {
            guarantee: {
              reason_codes: g.reason_codes.map(humaniseCode),
              doll_signals: g.doll_signals.map((s) => ({
                criterion: s.criterion,
                evidence: s.evidence,
              })),
              data_gaps: g.data_gaps,
              reasoning: g.reasoning_en,
              recommended_action: g.recommended_action,
            },
          }
        : {}),
      ...(d
        ? {
            damage: {
              views_covered: d.views_covered,
              views_missing: d.views_missing,
              findings: d.findings.map((f) => ({
                part: humaniseCode(f.part),
                evidence: f.evidence,
              })),
              restoration_signs: d.restoration_signs.map((s) => ({
                sign: s.sign,
                location: s.location,
                note: s.note,
              })),
              implied_parts: d.implied_parts.map(humaniseCode),
              hidden_damage_note: d.hidden_damage_note,
              overall_condition: d.overall_condition,
              assessment_note: d.assessment_note,
            },
          }
        : {}),
    };
  }

  // ------------------------------------------------------------ alignment

  /**
   * Arrays are matched to the English by position, so a translator that drops
   * or merges an element would attach the wrong Georgian sentence to the wrong
   * finding. That is worse than no Georgian at all — the reader would never
   * know. Length drift is repaired here (short arrays fall back to the English,
   * long ones are cut) and recorded on the row.
   */
  private align<E, T>(
    label: string,
    en: E[],
    ka: T[] | undefined,
    fallback: (e: E) => T,
    warnings: string[],
  ): T[] {
    const got = Array.isArray(ka) ? ka : [];
    if (got.length !== en.length) {
      warnings.push(`${label}: expected ${en.length} item(s), got ${got.length}`);
    }
    return en.map((e, i) => (i < got.length && got[i] != null ? got[i] : fallback(e)));
  }

  private alignGuarantee(
    en: GuaranteeAssessment,
    ka: GuaranteeTranslation | undefined,
    warnings: string[],
  ): GuaranteeTranslation {
    if (!ka) {
      warnings.push('guarantee: no translation returned');
      return {
        reason_codes: en.reason_codes,
        doll_signals: en.doll_signals.map((s) => ({
          criterion: s.criterion,
          evidence: s.evidence,
        })),
        data_gaps: en.data_gaps,
        reasoning: en.reasoning_en,
        recommended_action: en.recommended_action,
      };
    }
    return {
      reason_codes: this.align(
        'guarantee.reason_codes', en.reason_codes, ka.reason_codes, (c) => c, warnings,
      ),
      doll_signals: this.align(
        'guarantee.doll_signals',
        en.doll_signals,
        ka.doll_signals,
        (s) => ({ criterion: s.criterion, evidence: s.evidence }),
        warnings,
      ),
      data_gaps: this.align(
        'guarantee.data_gaps', en.data_gaps, ka.data_gaps, (g) => g, warnings,
      ),
      reasoning: ka.reasoning || en.reasoning_en,
      recommended_action: ka.recommended_action || en.recommended_action,
    };
  }

  private alignDamage(
    en: DamageAssessment,
    ka: DamageTranslation | undefined,
    warnings: string[],
  ): DamageTranslation {
    if (!ka) {
      warnings.push('damage: no translation returned');
      return {
        views_covered: en.views_covered,
        views_missing: en.views_missing,
        findings: en.findings.map((f) => ({ part: f.part, evidence: f.evidence })),
        restoration_signs: en.restoration_signs.map((s) => ({
          sign: s.sign, location: s.location, note: s.note,
        })),
        implied_parts: en.implied_parts,
        hidden_damage_note: en.hidden_damage_note,
        overall_condition: en.overall_condition,
        assessment_note: en.assessment_note,
      };
    }
    return {
      views_covered: this.align(
        'damage.views_covered', en.views_covered, ka.views_covered, (v) => v, warnings,
      ),
      views_missing: this.align(
        'damage.views_missing', en.views_missing, ka.views_missing, (v) => v, warnings,
      ),
      findings: this.align(
        'damage.findings',
        en.findings,
        ka.findings,
        (f) => ({ part: f.part, evidence: f.evidence }),
        warnings,
      ),
      restoration_signs: this.align(
        'damage.restoration_signs',
        en.restoration_signs,
        ka.restoration_signs,
        (s) => ({ sign: s.sign, location: s.location, note: s.note }),
        warnings,
      ),
      implied_parts: this.align(
        'damage.implied_parts', en.implied_parts, ka.implied_parts, (p) => p, warnings,
      ),
      hidden_damage_note: ka.hidden_damage_note || en.hidden_damage_note,
      overall_condition: ka.overall_condition || en.overall_condition,
      assessment_note: ka.assessment_note || en.assessment_note,
    };
  }
}

const LANG_NAMES: Record<string, string> = { ka: 'Georgian (kartuli)', ru: 'Russian' };
const langName = (lang: string) => LANG_NAMES[lang] ?? lang;

/**
 * FRONT_BUMPER_COVER -> "front bumper cover", before the translator sees it.
 *
 * Sending the raw code asks the model to decide whether it is an identifier to
 * preserve or a term to translate, and it guessed differently every time: Opus
 * handed FRONT_BUMPER_COVER straight back untranslated, Sonnet rendered the
 * "cover" as a button. Neither is a translation problem — it is an input
 * problem, so it is fixed here rather than argued with in the prompt.
 *
 * Only touched when the string really is a code; real prose is left alone.
 */
const CODE = /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/;
const humaniseCode = (s: string): string =>
  CODE.test(s.trim()) ? s.trim().replace(/_/g, ' ').toLowerCase() : s;
