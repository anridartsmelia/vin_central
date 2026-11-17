import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Role } from './user.entity';

/**
 * What a reviewer said about one part of one assessment.
 *
 * Three axes, not a thumb: an expert can dislike a correct REJECTED verdict and
 * like a confident wrong one, and six months from now nobody can tell which a
 * thumb meant. `correct` / `incorrect` / `missing` is a claim about the world,
 * which is the only kind of row the improvement step can use.
 */
export const FEEDBACK_VERDICTS = [
  'correct',
  'incorrect',
  /** Something that should be here is not — only valid on a whole block. */
  'missing',
  /** The reviewer withdrew an earlier mark. Kept as a row, never a delete. */
  'retracted',
] as const;
export type FeedbackVerdict = (typeof FEEDBACK_VERDICTS)[number];

/**
 * Why it is wrong. Optional, one tap, and the whole point of it is routing:
 * these do not all become prompt edits.
 */
export const FEEDBACK_DEFECTS = [
  /** Right answer, wrong reason — the conclusion holds, the evidence does not. */
  'unsupported',
  'wrong_part',
  'wrong_severity',
  'wrong_criterion',
  /** The model said we lacked data we actually hold. A collection bug. */
  'source_actually_held',
  /** Asserted something no source supports. */
  'hallucinated',
  /** True but useless — too vague to act on. */
  'too_vague',
  /** The English is right, the Georgian is not. Routes to the translator. */
  'bad_translation',
  'other',
] as const;
export type FeedbackDefect = (typeof FEEDBACK_DEFECTS)[number];

export type FeedbackOrigin =
  /** The reviewer marked this exact target. */
  | 'explicit'
  /** Expanded from a section-level "all correct". Weaker evidence; say so. */
  | 'affirmed';

@Entity('assessment_feedback')
// The common reads: everything on one report, and one reviewer's pass over it.
@Index('ix_assessment_feedback_assessment', ['assessmentId', 'targetPath'])
@Index('ix_assessment_feedback_reviewer', ['assessmentId', 'reviewerEmail'])
@Index('ix_assessment_feedback_section', ['sectionKey', 'verdict'])
export class AssessmentFeedback {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'assessment_id', type: 'integer' })
  assessmentId!: number;

  /** Denormalised so an export can group by vehicle without a join. */
  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  /** RFC 6901 pointer: `/damage/findings/3`, or a block's own path. */
  @Column({ name: 'target_path', type: 'text' })
  targetPath!: string;

  /** Which block this belongs to, for grouping without parsing the pointer. */
  @Column({ name: 'section_key', type: 'varchar', length: 48 })
  sectionKey!: string;

  @Column({ name: 'target_kind', type: 'varchar', length: 16 })
  targetKind!: 'section' | 'item';

  /**
   * What was on screen when the mark was made, frozen at write time by
   * resolving the pointer against the stored assessment. Assessment rows are
   * immutable, so this is belt and braces — but it makes every feedback row
   * self-describing, which is what lets an export be read years later, or a
   * different addressing scheme be derived from these rows without a backfill.
   */
  @Column({ name: 'target_value', type: 'jsonb', nullable: true })
  targetValue!: unknown;

  @Column({ type: 'varchar', length: 16 })
  verdict!: FeedbackVerdict;

  @Column({ type: 'varchar', length: 32, nullable: true })
  defect!: FeedbackDefect | null;

  /** Never required. Gating the most valuable sentiment behind writing a
   *  sentence between auction lots is how you end up with only thumbs-up. */
  @Column({ type: 'text', nullable: true })
  comment!: string | null;

  /** Which rendering the reviewer was reading. A `bad_translation` defect on an
   *  `en` row is a contradiction; this is how we can tell. */
  @Column({ type: 'varchar', length: 8, default: 'en' })
  lang!: string;

  @Column({ type: 'varchar', length: 16, default: 'explicit' })
  origin!: FeedbackOrigin;

  @Column({ name: 'reviewer_email', type: 'varchar', length: 190 })
  reviewerEmail!: string;

  /** Captured at write time: roles change, and a label's weight should not
   *  change retroactively because someone was promoted. */
  @Column({ name: 'reviewer_role', type: 'varchar', length: 32, nullable: true })
  reviewerRole!: Role | null;

  /** The model and wording being judged, copied from the assessment. */
  @Column({ name: 'prompt_version', type: 'varchar', length: 32, nullable: true })
  promptVersion!: string | null;

  @Column({ name: 'prompt_sha', type: 'varchar', length: 32, nullable: true })
  promptSha!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  model!: string | null;

  // Append-only. A reviewer changing their mind writes a new row; the current
  // state is the newest row per (assessment, target, reviewer). Nothing is ever
  // updated or deleted, so the sequence of opinions stays readable.
  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
