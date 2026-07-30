import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/** A row from an IAAI search CSV export, upserted by (vin, stockNumber). */
@Entity('iaai_lots')
@Unique('uq_iaai_vin_stock', ['vin', 'stockNumber'])
export class IaaiLot {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ name: 'stock_number', type: 'varchar', length: 32, nullable: true })
  stockNumber!: string | null;

  @Column({ type: 'int', nullable: true })
  year!: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  make!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  model!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  series!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  branch!: string | null;

  @Column({ name: 'title_document', type: 'varchar', length: 128, nullable: true })
  titleDocument!: string | null;

  @Column({ name: 'primary_damage', type: 'varchar', length: 128, nullable: true })
  primaryDamage!: string | null;

  @Column({ name: 'secondary_damage', type: 'varchar', length: 128, nullable: true })
  secondaryDamage!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  odometer!: string | null;

  @Column({ name: 'auction_date', type: 'varchar', length: 64, nullable: true })
  auctionDate!: string | null;

  @Column({ type: 'jsonb' })
  raw!: Record<string, string>;

  @CreateDateColumn({ name: 'imported_at' })
  importedAt!: Date;
}
