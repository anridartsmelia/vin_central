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

  @CreateDateColumn({ name: 'fetched_at' })
  fetchedAt!: Date;
}
