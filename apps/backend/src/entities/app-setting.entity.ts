import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Admin-editable configuration (spend cap, sourcing criteria). */
@Entity('app_settings')
export class AppSetting {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  key!: string;

  @Column({ type: 'jsonb' })
  value!: unknown;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
