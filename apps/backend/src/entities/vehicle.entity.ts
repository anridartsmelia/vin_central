import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { VIN_STATUS, VinStatus } from '../gathering/status';

/**
 * Canonical per-VIN profile (the anchor). Convenience "headline" fields are
 * computed from vehicle_attributes by source priority; full provenance lives
 * in vehicle_attributes and the per-source raw tables.
 */
@Entity('vehicles')
export class Vehicle {
  @PrimaryColumn({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ type: 'int', nullable: true })
  year!: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  make!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  model!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  mileage!: string | null;

  @Column({ name: 'primary_damage', type: 'varchar', length: 128, nullable: true })
  primaryDamage!: string | null;

  @Column({ name: 'market_value', type: 'varchar', length: 64, nullable: true })
  marketValue!: string | null;

  /** Canonical gathering status (KIR-8). Written by the orchestrator. */
  @Column({ name: 'gathering_status', type: 'varchar', length: 16, default: VIN_STATUS.PENDING })
  gatheringStatus!: VinStatus;

  @Column({ name: 'gathering_updated_at', type: 'timestamptz', nullable: true })
  gatheringUpdatedAt!: Date | null;

  @CreateDateColumn({ name: 'first_seen' })
  firstSeen!: Date;

  @UpdateDateColumn({ name: 'last_updated' })
  lastUpdated!: Date;
}
