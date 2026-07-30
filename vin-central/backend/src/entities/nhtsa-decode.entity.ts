import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** A single NHTSA vPIC decode. Appended on each (forced) collect. */
@Entity('nhtsa_decodes')
export class NhtsaDecode {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'varchar', length: 32 })
  vin!: string;

  @Column({ name: 'error_code', type: 'varchar', length: 16, nullable: true })
  errorCode!: string | null;

  @Column({ name: 'body_class', type: 'varchar', length: 128, nullable: true })
  bodyClass!: string | null;

  @Column({ name: 'displacement_l', type: 'varchar', length: 32, nullable: true })
  displacementL!: string | null;

  @Column({ name: 'drive_type', type: 'varchar', length: 64, nullable: true })
  driveType!: string | null;

  @Column({ name: 'fuel_type', type: 'varchar', length: 64, nullable: true })
  fuelType!: string | null;

  @Column({ name: 'plant_country', type: 'varchar', length: 128, nullable: true })
  plantCountry!: string | null;

  @Column({ type: 'jsonb' })
  raw!: Record<string, unknown>;

  @CreateDateColumn({ name: 'fetched_at' })
  fetchedAt!: Date;
}
