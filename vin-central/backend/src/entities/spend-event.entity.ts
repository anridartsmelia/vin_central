import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** One paid external call. Summed to enforce the spend cap. */
@Entity('spend_events')
export class SpendEvent {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  source!: string;           // apiauctions | carfax

  @Column({ type: 'varchar', length: 32, nullable: true })
  vin!: string | null;

  /** Cost in cents, so no float rounding. */
  @Column({ name: 'cost_cents', type: 'int', default: 0 })
  costCents!: number;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
