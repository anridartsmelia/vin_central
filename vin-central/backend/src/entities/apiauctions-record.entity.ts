import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** A single API Auctions get-car-vin fetch. Appended on each (forced) collect. */
@Entity('apiauctions_records')
export class ApiAuctionsRecord {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ name: 'auction_name', type: 'varchar', length: 64, nullable: true })
  auctionName!: string | null;

  @Column({ name: 'lot_number', type: 'varchar', length: 32, nullable: true })
  lotNumber!: string | null;

  @Column({ name: 'current_bid', type: 'int', nullable: true })
  currentBid!: number | null;

  @Column({ name: 'record_count', type: 'int', default: 0 })
  recordCount!: number;

  @Column({ name: 'photo_count', type: 'int', default: 0 })
  photoCount!: number;

  @Column({ type: 'jsonb' })
  raw!: unknown;

  @CreateDateColumn({ name: 'fetched_at' })
  fetchedAt!: Date;
}
