import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Per-user VIN lookup history (KIR-9). One row per (user, VIN): the first time
 * a user looks a VIN up we create it; later lookups bump `lastLookedUpAt` and
 * the counter. Vehicle data itself is shared platform-wide — this only records
 * who searched what, so each expert gets their own dashboard.
 */
@Entity('vin_lookups')
@Unique('uq_lookup_user_vin', ['userId', 'vin'])
export class VinLookup {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ name: 'user_id', type: 'int' })
  userId!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ name: 'lookup_count', type: 'int', default: 1 })
  lookupCount!: number;

  @CreateDateColumn({ name: 'first_looked_up_at' })
  firstLookedUpAt!: Date;

  @UpdateDateColumn({ name: 'last_looked_up_at' })
  lastLookedUpAt!: Date;
}
