import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type TranslationStatus = 'running' | 'done' | 'error';

/**
 * The Georgian rendering of one assessment.
 *
 * Kept out of `ai_assessments` on purpose. That row is the immutable record of
 * a decision; this is a presentation of it, and presentations get corrected.
 * Separating them means a bad translation can be re-run for a few cents without
 * touching — or appearing to touch — the decision itself, and it leaves room
 * for a second language later without another schema change.
 */
@Entity('ai_translations')
@Index('ux_ai_translations_assessment_lang', ['assessmentId', 'lang'], { unique: true })
export class AiTranslation {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ name: 'assessment_id', type: 'integer' })
  assessmentId!: number;

  /** ISO 639-1. Only 'ka' is produced today; the column is not an enum so
   *  adding Russian is a data change rather than a migration. */
  @Column({ type: 'varchar', length: 8, default: 'ka' })
  lang!: string;

  @Index()
  @Column({ type: 'varchar', length: 16, default: 'running' })
  status!: TranslationStatus;

  /**
   * `{ guarantee?, damage? }` — the same shape as the English, minus every
   * enum, number and index. Arrays are index-aligned with the English; the
   * service repairs and reports any drift rather than storing a shifted array.
   */
  @Column({ type: 'jsonb', nullable: true })
  payload!: Record<string, unknown> | null;

  /** Alignment repairs and anything else worth knowing when reading the text. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  warnings!: string[];

  @Column({ type: 'varchar', length: 64, nullable: true })
  model!: string | null;

  @Column({ name: 'prompt_version', type: 'varchar', length: 32, nullable: true })
  promptVersion!: string | null;

  /**
   * Fingerprint of the translation prompt, glossary included — separate from
   * the assessment's. Corrections land in that glossary as reviewers file
   * `bad_translation` marks, and this is what says whether a given Georgian
   * rendering predates a fix.
   */
  @Column({ name: 'prompt_sha', type: 'varchar', length: 32, nullable: true })
  promptSha!: string | null;

  @Column({ name: 'input_tokens', type: 'integer', default: 0 })
  inputTokens!: number;

  @Column({ name: 'output_tokens', type: 'integer', default: 0 })
  outputTokens!: number;

  @Column({ name: 'cost_cents', type: 'integer', default: 0 })
  costCents!: number;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
