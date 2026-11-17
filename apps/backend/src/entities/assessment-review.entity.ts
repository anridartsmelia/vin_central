import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { Role } from './user.entity';

/**
 * One reviewer's pass over one assessment — the envelope around their
 * individual marks.
 *
 * It exists to answer "has anyone looked at this, and did they finish?", which
 * the feedback rows alone cannot: a report with no marks is indistinguishable
 * from a report nobody opened, and "no corrections" is a result worth recording.
 *
 * Deliberately not a workflow. There is no adjudication, no contested state and
 * no reconciliation step: three people share an office, and every design that
 * added arbitration also had to exclude disputed items from the training set —
 * which throws away exactly the cases worth learning from. Two reviewers who
 * disagree get two rows, shown side by side.
 */
@Entity('assessment_reviews')
@Index('ux_assessment_reviews_one_per_reviewer', ['assessmentId', 'reviewerEmail'], {
  unique: true,
})
export class AssessmentReview {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ name: 'assessment_id', type: 'integer' })
  assessmentId!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ name: 'reviewer_email', type: 'varchar', length: 190 })
  reviewerEmail!: string;

  @Column({ name: 'reviewer_role', type: 'varchar', length: 32, nullable: true })
  reviewerRole!: Role | null;

  /** 'draft' while marks are being added, 'submitted' once signed off. */
  @Column({ type: 'varchar', length: 16, default: 'draft' })
  status!: 'draft' | 'submitted';

  /** Section keys the reviewer has marked, so the UI can show what is left. */
  @Column({ name: 'sections_reviewed', type: 'jsonb', default: () => "'[]'" })
  sectionsReviewed!: string[];

  /** Free note on the assessment as a whole, separate from any one block. */
  @Column({ type: 'text', nullable: true })
  note!: string | null;

  /**
   * The reviewer's own call, when it differs from the model's. This is the
   * single most valuable column in the schema for the improvement step and the cheapest to
   * fill: it is the only place a human states the answer rather than grading
   * one.
   */
  @Column({ name: 'corrected_verdict', type: 'varchar', length: 32, nullable: true })
  correctedVerdict!: string | null;

  @Column({ name: 'submitted_at', type: 'timestamptz', nullable: true })
  submittedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
