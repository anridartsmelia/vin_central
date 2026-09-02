import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** A single autohelperbot detail-page scrape. Appended per fetch. */
@Entity('autohelperbot_records')
export class AutohelperbotRecord {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ type: 'text', nullable: true })
  url!: string | null;

  @Column({ name: 'photo_count', type: 'int', default: 0 })
  photoCount!: number;

  /** Full structured scrape payload (characteristics, price trend, photos, raw_text). */
  @Column({ type: 'jsonb' })
  raw!: unknown;

  @CreateDateColumn({ name: 'fetched_at' })
  fetchedAt!: Date;
}
