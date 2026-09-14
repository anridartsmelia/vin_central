import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type AssessmentStatus = 'running' | 'done' | 'error';
export type Verdict = 'REJECTED' | 'ELIGIBLE' | 'ELIGIBLE_DOLL_RISK';

/** One line of progress, shown live in the UI while status is 'running'. */
export interface AssessmentStep {
  label: string;
  detail: string;
  state: 'running' | 'done' | 'skipped';
}

/**
 * One AI evaluation of one VIN. Rows are NEVER updated once complete — a
 * re-evaluation writes a new row, so "what did we decide in March, and why?"
 * always has an answer. See docs/architecture/AI_ARCHITECTURE.md §12.
 */
@Entity('ai_assessments')
// One live run per VIN, enforced by the database rather than by a read-then-write
// in the service: two clicks arriving together must not buy the same assessment
// twice. Settled rows are exempt, so the audit history still accumulates.
@Index('ux_ai_assessments_live_vin', ['vin'], { unique: true, where: "status = 'running'" })
export class AiAssessment {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Index()
  @Column({ type: 'varchar', length: 16, default: 'running' })
  status!: AssessmentStatus;

  /** Progress steps for the UI while status is 'running'. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  steps!: AssessmentStep[];

  @Column({ type: 'varchar', length: 32, nullable: true })
  verdict!: Verdict | null;

  @Column({ name: 'reason_codes', type: 'jsonb', default: () => "'[]'" })
  reasonCodes!: string[];

  @Column({ name: 'doll_confidence', type: 'real', nullable: true })
  dollConfidence!: number | null;

  /** Full GuaranteeAssessment as returned by the model. */
  @Column({ type: 'jsonb', nullable: true })
  guarantee!: Record<string, unknown> | null;

  /** Full DamageAssessment, or null when there were no usable photos. */
  @Column({ type: 'jsonb', nullable: true })
  damage!: Record<string, unknown> | null;

  /** Photo URLs actually analysed, in the order the model saw them. */
  @Column({ name: 'photo_urls', type: 'jsonb', default: () => "'[]'" })
  photoUrls!: string[];

  @Column({ type: 'text', nullable: true })
  vehicle!: string | null;

  @Column({ type: 'text', nullable: true })
  coverage!: string | null;

  // --- audit: everything needed to explain or replay this decision ---
  @Column({ type: 'varchar', length: 64, nullable: true })
  model!: string | null;

  @Column({ name: 'prompt_version', type: 'varchar', length: 32, nullable: true })
  promptVersion!: string | null;

  /**
   * Fingerprint of the exact prompt text used, wrappers included. The version
   * string is a promise a human has to keep; this is the fact. Two runs that
   * disagree here were not asked the same question, whatever their version says.
   */
  @Column({ name: 'prompt_sha', type: 'varchar', length: 32, nullable: true })
  promptSha!: string | null;

  @Column({ name: 'input_tokens', type: 'integer', default: 0 })
  inputTokens!: number;

  @Column({ name: 'output_tokens', type: 'integer', default: 0 })
  outputTokens!: number;

  @Column({ name: 'cost_cents', type: 'integer', default: 0 })
  costCents!: number;

  @Column({ name: 'requested_by', type: 'varchar', length: 190, nullable: true })
  requestedBy!: string | null;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
