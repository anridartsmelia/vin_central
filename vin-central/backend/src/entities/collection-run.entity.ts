import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type RunSource =
  | 'collect_vin'
  | 'collect_carfax'
  | 'collect_autohelperbot'
  | 'import_copart'
  | 'import_iaai'
  | 'scrape_copart'
  | 'scrape_iaai'
  | 'scrape_autoastat'
  | 'sync_myauto'
  | 'discovery_scan';

export type RunStatus = 'running' | 'success' | 'error' | 'skipped';

/**
 * Audit log of every trigger from the UI (collection, import, scrape).
 */
@Entity('collection_runs')
export class CollectionRun {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  source!: RunSource;

  @Column({ type: 'varchar', length: 32, nullable: true })
  vin!: string | null;

  @Column({ type: 'varchar', length: 16 })
  status!: RunStatus;

  @Column({ type: 'text', nullable: true })
  message!: string | null;

  /** Per-run details: what was fetched vs cached, row counts, etc. */
  @Column({ type: 'jsonb', nullable: true })
  details!: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'started_at' })
  startedAt!: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
