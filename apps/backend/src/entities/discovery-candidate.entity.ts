import {
  Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique, UpdateDateColumn,
} from 'typeorm';

/** A lot from Copart/IAAI that matched the sourcing criteria. */
@Entity('discovery_candidates')
@Unique('uq_candidate_source_lot', ['source', 'lotRef'])
export class DiscoveryCandidate {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ type: 'varchar', length: 16 })
  source!: string;           // copart | iaai

  @Column({ name: 'lot_ref', type: 'varchar', length: 32 })
  lotRef!: string;

  @Column({ type: 'int', nullable: true })
  year!: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  make!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  model!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  damage!: string | null;

  @Column({ name: 'odometer_km', type: 'int', nullable: true })
  odometerKm!: number | null;

  @Column({ name: 'price_usd', type: 'numeric', precision: 12, scale: 2, nullable: true })
  priceUsd!: number | null;

  /** 'new' until an expert triages it. */
  @Index()
  @Column({ type: 'varchar', length: 16, default: 'new' })
  status!: string;           // new | enriched | dismissed

  @Column({ name: 'matched_on', type: 'jsonb', nullable: true })
  matchedOn!: unknown;

  @CreateDateColumn({ name: 'found_at' })
  foundAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
