import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiAssessment } from '../entities/ai-assessment.entity';
import {
  AssessmentFeedback,
  type FeedbackDefect,
  type FeedbackVerdict,
} from '../entities/assessment-feedback.entity';
import { AssessmentReview } from '../entities/assessment-review.entity';
import type { AuthUser } from '../auth/decorators';
import {
  REPORT_SECTIONS,
  resolvePointer,
  sectionByPath,
  splitItemPointer,
  type ReportSection,
} from './report-sections';

export interface MarkInput {
  targetPath: string;
  verdict: FeedbackVerdict;
  defect?: FeedbackDefect | null;
  comment?: string | null;
  lang?: string;
}

const MAX_COMMENT = 4000;

/** One `assessment_feedback` row as a raw `query()` hands it back. */
interface RawMark {
  id: number;
  target_path: string;
  section_key: string;
  target_kind: 'section' | 'item';
  verdict: FeedbackVerdict;
  defect: FeedbackDefect | null;
  comment: string | null;
  lang: string;
  origin: string;
  reviewer_email: string;
  reviewer_role: string | null;
  created_at: Date;
}

/**
 * Reviewer feedback on assessments — collection only.
 *
 * Two rules shape everything here:
 *
 *  1. The client sends an *address*, never a value. Pointers are resolved
 *     server-side against the stored assessment, so the frozen `target_value`
 *     on each row is evidence rather than a claim.
 *  2. Nothing is ever updated or deleted. Changing your mind appends a row;
 *     the current state is the newest row per (target, reviewer).
 */
@Injectable()
export class AiFeedbackService {
  private readonly logger = new Logger(AiFeedbackService.name);

  constructor(
    @InjectRepository(AssessmentFeedback) private repo: Repository<AssessmentFeedback>,
    @InjectRepository(AssessmentReview) private reviews: Repository<AssessmentReview>,
    @InjectRepository(AiAssessment) private assessments: Repository<AiAssessment>,
  ) {}

  /** The addressing vocabulary, so the UI never hard-codes a pointer. */
  sections(): ReportSection[] {
    return REPORT_SECTIONS;
  }

  // ------------------------------------------------------------------ read

  /**
   * Everything the review UI needs for one assessment: the current mark per
   * target per reviewer, plus this reviewer's own envelope.
   *
   * `DISTINCT ON` rather than a `superseded` flag: append-only means the newest
   * row already *is* the answer, and a flag would need updating — which is the
   * one thing this table does not do.
   */
  async forAssessment(assessmentId: number, viewer?: AuthUser) {
    // Sibling routes 404 on an unknown id; this one used to answer with an
    // empty feedback state, so the UI would happily render a review panel for
    // a report that does not exist.
    if (!(await this.assessments.existsBy({ id: assessmentId }))) {
      throw new NotFoundException(`No assessment #${assessmentId}`);
    }
    const current: RawMark[] = await this.repo.query(
      `SELECT DISTINCT ON (target_path, reviewer_email) *
         FROM assessment_feedback
        WHERE assessment_id = $1
        ORDER BY target_path, reviewer_email, id DESC`,
      [assessmentId],
    );
    const marks = current
      .filter((m) => m.verdict !== 'retracted')
      .map((m) => this.toDto(m));

    const reviewRows = await this.reviews.find({
      where: { assessmentId },
      order: { id: 'ASC' },
    });

    return {
      assessmentId,
      marks,
      mine: viewer ? marks.filter((m) => m.reviewerEmail === viewer.email) : [],
      reviews: reviewRows,
      myReview: viewer
        ? (reviewRows.find((r) => r.reviewerEmail === viewer.email) ?? null)
        : null,
      summary: this.summarise(marks),
    };
  }

  /**
   * A raw `query()` returns the database's own column names, not the entity's
   * properties — so this maps by column. Reaching for `m.targetPath` on one of
   * these rows silently yields undefined, which is exactly how the first cut of
   * this shipped a summary keyed entirely on the string "undefined".
   */
  private toDto(m: RawMark) {
    return {
      id: m.id,
      targetPath: m.target_path,
      sectionKey: m.section_key,
      targetKind: m.target_kind,
      verdict: m.verdict,
      defect: m.defect,
      comment: m.comment,
      lang: m.lang,
      origin: m.origin,
      reviewerEmail: m.reviewer_email,
      reviewerRole: m.reviewer_role,
      createdAt: m.created_at,
    };
  }

  /** Counts per section — drives the "3 corrections" badges in the report. */
  private summarise(marks: ReturnType<AiFeedbackService['toDto']>[]) {
    const bySection: Record<
      string,
      { correct: number; incorrect: number; missing: number; comments: number }
    > = {};
    for (const m of marks) {
      const s = (bySection[m.sectionKey] ??= {
        correct: 0, incorrect: 0, missing: 0, comments: 0,
      });
      if (m.verdict === 'correct') s.correct++;
      else if (m.verdict === 'incorrect') s.incorrect++;
      else if (m.verdict === 'missing') s.missing++;
      if (m.comment) s.comments++;
    }
    return {
      bySection,
      total: marks.length,
      corrections: marks.filter((m) => m.verdict !== 'correct').length,
    };
  }

  // ----------------------------------------------------------------- write

  /**
   * Record one mark. A section-level `correct` also writes one `affirmed` row
   * per item in that section — item-level labels at section-level effort, which
   * is the only way per-item data gets collected at all. Items the reviewer has
   * already marked explicitly are left alone, so a blanket "all correct" can
   * never overwrite a specific dissent, whichever order they were clicked in.
   */
  async record(assessmentId: number, input: MarkInput, user: AuthUser) {
    const assessment = await this.assessments.findOneBy({ id: assessmentId });
    if (!assessment) throw new NotFoundException(`No assessment #${assessmentId}`);
    if (assessment.status === 'running') {
      throw new BadRequestException('This assessment is still running.');
    }

    const doc = { guarantee: assessment.guarantee, damage: assessment.damage };
    const target = this.locate(input.targetPath, doc);
    const verdict = this.checkVerdict(input, target.section, target.kind);
    const comment = normaliseComment(input.comment);

    if (input.defect && verdict !== 'incorrect' && verdict !== 'missing') {
      throw new BadRequestException(
        `A defect only applies to 'incorrect' or 'missing', not '${verdict}'.`,
      );
    }

    const base = {
      assessmentId,
      vin: assessment.vin,
      lang: input.lang === 'ka' ? 'ka' : 'en',
      reviewerEmail: user.email,
      reviewerRole: user.role,
      promptVersion: assessment.promptVersion,
      promptSha: assessment.promptSha,
      model: assessment.model,
    };

    const rows: AssessmentFeedback[] = [
      this.repo.create({
        ...base,
        targetPath: input.targetPath,
        sectionKey: target.section.key,
        targetKind: target.kind,
        targetValue: target.value ?? null,
        verdict,
        defect: input.defect ?? null,
        comment,
        origin: 'explicit',
      }),
    ];

    // A section-level 'correct' or its withdrawal both fan out over the items.
    // Withdrawal has to: a reviewer who un-ticks "all correct" has withdrawn the
    // labels it created, and leaving them behind would keep feeding the improvement step
    // labels a human explicitly took back.
    const fansOut =
      (verdict === 'correct' || verdict === 'retracted') &&
      target.kind === 'section' &&
      target.section.items;
    if (fansOut) {
      const container = target.section.items as string;
      const items = resolvePointer(doc, container);
      if (Array.isArray(items) && items.length) {
        const explicit = await this.explicitItemPaths(assessmentId, user.email, container);
        for (let i = 0; i < items.length; i++) {
          const path = `${container}/${i}`;
          // Never touch an item the reviewer judged themselves — in either
          // direction. A blanket tick must not overwrite a specific dissent,
          // and un-ticking it must not erase one either.
          if (explicit.has(path)) continue;
          rows.push(
            this.repo.create({
              ...base,
              targetPath: path,
              sectionKey: target.section.key,
              targetKind: 'item',
              targetValue: items[i] ?? null,
              verdict,
              defect: null,
              comment: null,
              // Weaker evidence than a mark someone actually looked at, and
              // labelled as such so the improvement step can weight or exclude it.
              origin: 'affirmed',
            }),
          );
        }
      }
    }

    await this.repo.save(rows);
    await this.touchReview(assessment, user, target.section.key);
    this.logger.log(
      `feedback on #${assessmentId} ${input.targetPath} = ${verdict} ` +
        `by ${user.email} (+${rows.length - 1} affirmed)`,
    );
    return this.forAssessment(assessmentId, user);
  }

  /** Withdraw an earlier mark. Appends 'retracted'; deletes nothing. */
  async retract(assessmentId: number, targetPath: string, user: AuthUser) {
    return this.record(
      assessmentId,
      { targetPath, verdict: 'retracted', lang: 'en' },
      user,
    );
  }

  /**
   * The reviewer's envelope. `submit` signs it off; everything before that is a
   * draft, so a half-finished pass is visibly half-finished rather than absent.
   */
  async saveReview(
    assessmentId: number,
    input: { note?: string | null; correctedVerdict?: string | null; submit?: boolean },
    user: AuthUser,
  ) {
    const assessment = await this.assessments.findOneBy({ id: assessmentId });
    if (!assessment) throw new NotFoundException(`No assessment #${assessmentId}`);

    const existing = await this.reviews.findOneBy({
      assessmentId,
      reviewerEmail: user.email,
    });
    const row =
      existing ??
      this.reviews.create({
        assessmentId,
        vin: assessment.vin,
        reviewerEmail: user.email,
        reviewerRole: user.role,
        sectionsReviewed: [],
      });

    if (input.note !== undefined) row.note = normaliseComment(input.note);
    if (input.correctedVerdict !== undefined) {
      row.correctedVerdict = input.correctedVerdict || null;
    }
    if (input.submit) {
      row.status = 'submitted';
      row.submittedAt = new Date();
    }
    row.reviewerRole = user.role;
    await this.reviews.save(row);
    return this.forAssessment(assessmentId, user);
  }

  // --------------------------------------------------------------- exports

  /**
   * Everything the improvement step needs, flat, newest first. Georgian comments are
   * exported verbatim: the reviewer's own words are the evidence, and a
   * paraphrase would be the thing we then trained on.
   */
  async exportRows(opts: { since?: Date; limit?: number } = {}) {
    const limit = Math.min(opts.limit ?? 1000, 5000);
    const params: unknown[] = [];
    let where = '';
    if (opts.since) {
      params.push(opts.since);
      where = `WHERE f.created_at >= $1`;
    }
    params.push(limit);
    return this.repo.query(
      `SELECT f.id, f.created_at, f.assessment_id, f.vin, f.target_path,
              f.section_key, f.target_kind, f.target_value, f.verdict, f.defect,
              f.comment, f.lang, f.origin, f.reviewer_email, f.reviewer_role,
              f.prompt_version, f.prompt_sha, f.model,
              a.verdict AS assessment_verdict, a.doll_confidence, a.coverage
         FROM assessment_feedback f
         JOIN ai_assessments a ON a.id = f.assessment_id
         ${where}
        ORDER BY f.id DESC
        LIMIT $${params.length}`,
      params,
    );
  }

  /**
   * The improvement dashboard, and an honest one: at single-digit assessment counts
   * every rate here is noise, so the raw counts are reported and no percentage
   * is computed for the caller.
   */
  async stats() {
    const bySection = await this.repo.query(
      `SELECT section_key, verdict, origin, COUNT(*)::int AS n
         FROM assessment_feedback
        WHERE verdict <> 'retracted'
        GROUP BY 1, 2, 3
        ORDER BY 1, 2`,
    );
    const byDefect = await this.repo.query(
      `SELECT defect, COUNT(*)::int AS n
         FROM assessment_feedback
        WHERE defect IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC`,
    );
    const coverage = await this.repo.query(
      `SELECT
         (SELECT COUNT(*)::int FROM ai_assessments WHERE status = 'done') AS assessments,
         (SELECT COUNT(DISTINCT assessment_id)::int FROM assessment_reviews) AS reviewed,
         (SELECT COUNT(*)::int FROM assessment_reviews WHERE status = 'submitted') AS submitted,
         (SELECT COUNT(*)::int FROM assessment_feedback WHERE origin = 'explicit'
            AND verdict <> 'retracted') AS explicit_marks,
         (SELECT COUNT(*)::int FROM assessment_feedback WHERE comment IS NOT NULL) AS comments`,
    );
    const reviewers = await this.repo.query(
      `SELECT reviewer_email, reviewer_role, COUNT(*)::int AS marks,
              COUNT(*) FILTER (WHERE verdict = 'incorrect')::int AS incorrect,
              COUNT(*) FILTER (WHERE verdict = 'missing')::int AS missing
         FROM assessment_feedback
        WHERE origin = 'explicit' AND verdict <> 'retracted'
        GROUP BY 1, 2 ORDER BY 3 DESC`,
    );
    return { bySection, byDefect, reviewers, ...(coverage[0] ?? {}) };
  }

  // ---------------------------------------------------------------- helpers

  /**
   * Turn a pointer into a section, a kind and the value to freeze. A section's
   * frozen value is built from its declared fields rather than the pointer
   * itself, because two blocks on screen (`hidden_damage`, `coverage`) span
   * several fields and have no single node of their own.
   */
  private locate(path: string, doc: unknown) {
    const section = sectionByPath(path);
    if (section) {
      const value =
        section.fields.length === 1
          ? resolvePointer(doc, section.fields[0])
          : Object.fromEntries(section.fields.map((f) => [f, resolvePointer(doc, f)]));
      return { section, kind: 'section' as const, value };
    }

    const split = splitItemPointer(path);
    if (!split) throw new BadRequestException(`Not an addressable target: ${path}`);
    const container = REPORT_SECTIONS.find((s) => s.items === split.container);
    if (!container) {
      throw new BadRequestException(`Not an addressable list: ${split.container}`);
    }
    const arr = resolvePointer(doc, split.container);
    if (!Array.isArray(arr) || split.index >= arr.length) {
      throw new BadRequestException(
        `${path} does not exist on this assessment — it has ` +
          `${Array.isArray(arr) ? arr.length : 0} item(s).`,
      );
    }
    return { section: container, kind: 'item' as const, value: arr[split.index] };
  }

  private checkVerdict(
    input: MarkInput,
    section: ReportSection,
    kind: 'section' | 'item',
  ): FeedbackVerdict {
    const v = input.verdict;
    if (v === 'missing') {
      if (kind !== 'section') {
        throw new BadRequestException(
          `'missing' describes a whole block, not one item — mark ${section.path}.`,
        );
      }
      if (!section.omittable) {
        throw new BadRequestException(`'${section.key}' cannot be incomplete.`);
      }
    }
    if (v === 'correct' && !section.affirmable) {
      throw new BadRequestException(
        `'${section.key}' records what happened; there is nothing to affirm. ` +
          `Report a problem with it instead.`,
      );
    }
    return v;
  }

  /** Item paths in this container the reviewer has already judged themselves. */
  private async explicitItemPaths(
    assessmentId: number,
    email: string,
    container: string,
  ): Promise<Set<string>> {
    // ESCAPE, because every container path contains an underscore
    // (`/damage/restoration_signs`) and LIKE reads those as single-character
    // wildcards. Harmless against today's fixed set of paths, wrong the moment
    // two sections differ by one character.
    const rows: { target_path: string }[] = await this.repo.query(
      `SELECT DISTINCT target_path
         FROM assessment_feedback
        WHERE assessment_id = $1 AND reviewer_email = $2
          AND origin = 'explicit' AND target_path LIKE $3 ESCAPE '\\'`,
      [assessmentId, email, `${container.replace(/[\\%_]/g, '\\$&')}/%`],
    );
    return new Set(rows.map((r) => r.target_path));
  }

  /** Keep the envelope in step: reviewing a block starts a draft if none exists. */
  private async touchReview(a: AiAssessment, user: AuthUser, sectionKey: string) {
    const existing = await this.reviews.findOneBy({
      assessmentId: a.id,
      reviewerEmail: user.email,
    });
    if (!existing) {
      await this.reviews.save(
        this.reviews.create({
          assessmentId: a.id,
          vin: a.vin,
          reviewerEmail: user.email,
          reviewerRole: user.role,
          status: 'draft',
          sectionsReviewed: [sectionKey],
        }),
      );
      return;
    }
    if (!existing.sectionsReviewed.includes(sectionKey)) {
      existing.sectionsReviewed = [...existing.sectionsReviewed, sectionKey];
    }
    existing.reviewerRole = user.role;
    await this.reviews.save(existing);
  }
}

function normaliseComment(c: string | null | undefined): string | null {
  if (c == null) return null;
  const t = c.trim();
  if (!t) return null;
  return t.length > MAX_COMMENT ? t.slice(0, MAX_COMMENT) : t;
}
