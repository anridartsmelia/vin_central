import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * A listing from myauto.ge (Georgian marketplace), fetched from their public
 * JSON API. Keyed by the site's own `car_id` — NOT by VIN, because myauto
 * masks VINs to the first 6 characters (e.g. "KMHLR4***********") and only
 * publishes them for a minority of listings. Treat this primarily as local
 * market/pricing data; `vinPrefix` is kept for coarse matching only.
 */
@Entity('myauto_listings')
export class MyautoListing {
  /** myauto.ge car_id */
  @PrimaryColumn({ name: 'car_id', type: 'bigint' })
  carId!: string;

  /** First ~6 chars of the VIN when published, e.g. "KMHLR4". Not joinable. */
  @Index()
  @Column({ name: 'vin_prefix', type: 'varchar', length: 24, nullable: true })
  vinPrefix!: string | null;

  @Column({ type: 'int', nullable: true })
  year!: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  make!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  model!: string | null;

  @Column({ name: 'price_usd', type: 'numeric', precision: 12, scale: 2, nullable: true })
  priceUsd!: number | null;

  @Column({ name: 'predicted_price', type: 'numeric', precision: 12, scale: 2, nullable: true })
  predictedPrice!: number | null;

  @Column({ name: 'run_km', type: 'int', nullable: true })
  runKm!: number | null;

  @Column({ name: 'engine_volume', type: 'int', nullable: true })
  engineVolume!: number | null;

  @Column({ type: 'int', nullable: true })
  hp!: number | null;

  @Column({ name: 'customs_passed', type: 'boolean', nullable: true })
  customsPassed!: boolean | null;

  @Column({ name: 'is_auction', type: 'boolean', nullable: true })
  isAuction!: boolean | null;

  @Column({ name: 'dealer_title', type: 'varchar', length: 190, nullable: true })
  dealerTitle!: string | null;

  @Column({ name: 'order_date', type: 'varchar', length: 32, nullable: true })
  orderDate!: string | null;

  /** Public listing URL. */
  @Column({ type: 'text', nullable: true })
  url!: string | null;

  /** Full raw item from the API — nothing lost (121 fields). */
  @Column({ type: 'jsonb' })
  raw!: Record<string, unknown>;

  @CreateDateColumn({ name: 'first_seen' })
  firstSeen!: Date;

  @UpdateDateColumn({ name: 'last_seen' })
  lastSeen!: Date;
}
