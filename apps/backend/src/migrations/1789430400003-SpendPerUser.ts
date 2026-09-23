import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Attribute each paid call to the user who caused it.
 *
 * The monthly cap was global, so any authenticated user could consume the whole
 * budget and nothing recorded who. Nullable: scheduled work has no user, and
 * rows written before this column existed cannot be attributed retroactively.
 */
export class SpendPerUser1789430400003 implements MigrationInterface {
  name = 'SpendPerUser1789430400003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "spend_events" ADD COLUMN IF NOT EXISTS "user_email" character varying(190)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_spend_events_user_email"
         ON "spend_events" ("user_email")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_spend_events_user_email"`);
    await queryRunner.query(`ALTER TABLE "spend_events" DROP COLUMN IF EXISTS "user_email"`);
  }
}
