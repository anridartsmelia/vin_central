import {
  Column,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export type FieldKind = 'specs' | 'market' | 'history' | 'other';

/**
 * Field-level provenance. One row per (VIN, attribute name, source): the value
 * that source reported for that parameter. Same parameter from several sources
 * = several rows, so you can always see "what came from where". The canonical
 * value on the Vehicle profile is chosen from these by source priority.
 */
@Entity('vehicle_attributes')
@Unique('uq_attr_vin_name_source', ['vin', 'name', 'source'])
@Index(['vin', 'name'])
export class VehicleAttribute {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  /** Canonical parameter name, e.g. mileage, primary_damage, market_value, make. */
  @Column({ type: 'varchar', length: 64 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  value!: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  unit!: string | null;

  @Column({ name: 'field_kind', type: 'varchar', length: 16 })
  fieldKind!: FieldKind;

  /** Source key, e.g. nhtsa, apiauctions, copart, iaai, carfax, autohelperbot. */
  @Column({ type: 'varchar', length: 32 })
  source!: string;

  /** Row id in the source's raw table this value came from (best effort). */
  @Column({ name: 'source_row_id', type: 'int', nullable: true })
  sourceRowId!: number | null;

  @UpdateDateColumn({ name: 'observed_at' })
  observedAt!: Date;
}
