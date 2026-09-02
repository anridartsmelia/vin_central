import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type ScrapeSource = 'myauto' | 'autohelperbot' | 'copart' | 'iaai';
export const SCRAPE_SOURCES: ScrapeSource[] = ['myauto', 'autohelperbot', 'copart', 'iaai'];

export type ScrapeJobStatus = 'pending' | 'claimed' | 'running' | 'success' | 'error' | 'cancelled';

/**
 * A unit of scraper work. The backend (manual trigger or schedule) enqueues
 * rows; a worker process claims them over HTTP, runs the scraper, and reports
 * back. This replaces spawning Python as a child process — backend and workers
 * can now live in different containers.
 */
@Entity('scrape_jobs')
export class ScrapeJob {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  source!: ScrapeSource;

  /** Source-specific arguments, e.g. { maxPages: 40, vin: "..." }. */
  @Column({ type: 'jsonb', default: {} })
  args!: Record<string, unknown>;

  @Index()
  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status!: ScrapeJobStatus;

  /** 'manual' (user pressed run) or 'schedule' (interval dispatcher). */
  @Column({ name: 'trigger_type', type: 'varchar', length: 16, default: 'manual' })
  triggerType!: 'manual' | 'schedule';

  @Column({ name: 'requested_by', type: 'varchar', length: 190, nullable: true })
  requestedBy!: string | null;

  /** Hostname of the worker that claimed the job. */
  @Column({ name: 'worker_id', type: 'varchar', length: 190, nullable: true })
  workerId!: string | null;

  @Column({ type: 'text', nullable: true })
  message!: string | null;

  /** Summary the worker reports on completion (counts etc). */
  @Column({ type: 'jsonb', nullable: true })
  result!: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @Column({ name: 'claimed_at', type: 'timestamptz', nullable: true })
  claimedAt!: Date | null;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
