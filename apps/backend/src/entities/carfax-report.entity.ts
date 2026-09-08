import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** A single CarFax report fetch (PDF stored on disk). Appended per fetch. */
@Entity('carfax_reports')
export class CarfaxReport {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ type: 'varchar', length: 32 })
  status!: string;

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
