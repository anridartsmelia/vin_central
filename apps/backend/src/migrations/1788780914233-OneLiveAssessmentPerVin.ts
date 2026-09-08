import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A VIN is assessed once. The service refuses a second request, but two
 * requests arriving together would both pass that check — this makes the
 * guarantee the database's, not the read-then-write's.
 */
export class OneLiveAssessmentPerVin1788780914233 implements MigrationInterface {
  name = 'OneLiveAssessmentPerVin1788780914233';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "ux_ai_assessments_live_vin" ON "ai_assessments" ("vin") WHERE status = 'running'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."ux_ai_assessments_live_vin"`);
  }
}
