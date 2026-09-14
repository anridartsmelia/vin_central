import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * A single CarFax report fetch. Appended per fetch — including the ones that
 * came back with nothing.
 *
 * A row is written whether or not a report exists, because "we asked CarFax and
 * they have nothing for this VIN" and "nobody has ever asked" are different
 * facts, and only the first one lets an AI assessment proceed honestly. Readers
 * that want an actual report must filter on `status = 'Success'`.
 */
@Entity('carfax_reports')
export class CarfaxReport {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  /** 'Success', or the reason the attempt produced no report. */
  @Column({ type: 'varchar', length: 32 })
  status!: string;

  /** Why a non-Success attempt failed — shown to the reviewer, not the model. */
  @Column({ type: 'text', nullable: true })
  message!: string | null;

  @Column({ name: 'file_path', type: 'text', nullable: true })
  filePath!: string | null;

  /**
   * The PDF's text, extracted once and cached here. The AI pipeline reads this
   * rather than the PDF: markdown-ish text is a fraction of the tokens, and a
   * report is worth converting once per VIN, not once per assessment.
   */
  @Column({ type: 'text', nullable: true })
  text!: string | null;

  @CreateDateColumn({ name: 'fetched_at' })
  fetchedAt!: Date;
}
