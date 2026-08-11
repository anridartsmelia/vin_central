import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { JobStatus } from '../gathering/status';

/**
 * One source's work within a VIN gathering run (KIR-50).
 * The per-VIN status is derived from these rows — see gathering/status.ts.
 */
@Entity('gathering_jobs')
@Index(['vin', 'source'])
export class GatheringJob {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  /** apiauctions | nhtsa | carfax | autohelperbot */
  @Column({ type: 'varchar', length: 32 })
  source!: string;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status!: JobStatus;

  /** How many times we've tried this source in this run. */
  @Column({ type: 'int', default: 0 })
  attempts!: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError!: string | null;

  /** Correlates all jobs belonging to the same run. */
  @Index()
  @Column({ name: 'run_id', type: 'int', nullable: true })
  runId!: number | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
