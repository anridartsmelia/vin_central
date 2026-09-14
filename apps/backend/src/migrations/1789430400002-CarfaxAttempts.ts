import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Record why a CarFax attempt produced no report.
 *
 * A failed attempt is now persisted as a row (status `NotFound` / `Timeout` /
 * `Error`), so "CarFax has nothing for this VIN" is distinguishable from
 * "nobody has ever asked". The AI gate needs that distinction: without it, a
 * VIN CarFax genuinely has no report for could never be assessed.
 */
export class CarfaxAttempts1789430400002 implements MigrationInterface {
  name = 'CarfaxAttempts1789430400002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "carfax_reports" ADD COLUMN IF NOT EXISTS "message" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "carfax_reports" DROP COLUMN IF EXISTS "message"`);
  }
}
