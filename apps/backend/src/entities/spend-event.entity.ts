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

  /**
   * Who caused the spend. Nullable because scheduled work has no user, and
   * because rows written before this column existed have no answer.
   *
   * Without it the monthly cap was the only control and it could not say who
   * had consumed it — one person could exhaust the shared budget in a morning
   * and nothing in the system would name them.
   */
  @Index()
  @Column({ name: 'user_email', type: 'varchar', length: 190, nullable: true })
  userEmail!: string | null;

  /** Cost in cents, so no float rounding. */
  @Column({ name: 'cost_cents', type: 'int', default: 0 })
  costCents!: number;

  @Index()
  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
