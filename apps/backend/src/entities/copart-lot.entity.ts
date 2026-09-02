import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/** A row from a Copart inventory CSV export, upserted by (vin, lotNumber). */
@Entity('copart_lots')
@Unique('uq_copart_vin_lot', ['vin', 'lotNumber'])
export class CopartLot {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ name: 'lot_number', type: 'varchar', length: 32, nullable: true })
  lotNumber!: string | null;

  @Column({ type: 'int', nullable: true })
  year!: number | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  make!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  model!: string | null;

  @Column({ name: 'title_code', type: 'varchar', length: 128, nullable: true })
  titleCode!: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true })
  damage!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  odometer!: string | null;

  @Column({ name: 'current_bid', type: 'varchar', length: 64, nullable: true })
  currentBid!: string | null;

  @Column({ name: 'est_retail_value', type: 'varchar', length: 64, nullable: true })
  estRetailValue!: string | null;

  @Column({ name: 'sale_date', type: 'varchar', length: 64, nullable: true })
  saleDate!: string | null;

  @Column({ name: 'sale_name', type: 'varchar', length: 128, nullable: true })
  saleName!: string | null;

  @Column({ name: 'lot_url', type: 'text', nullable: true })
  lotUrl!: string | null;

  @Column({ type: 'jsonb' })
  raw!: Record<string, string>;

  @CreateDateColumn({ name: 'imported_at' })
  importedAt!: Date;
}
