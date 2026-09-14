import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Georgian renderings of assessments, plus the prompt fingerprint.
 *
 * Idempotent throughout. A schema built by `synchronize` once got ahead of the
 * migration table and the service then refused to boot; every statement here
 * can run against a database that already has the object.
 */
export class AiTranslations1789430400000 implements MigrationInterface {
  name = 'AiTranslations1789430400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "ai_translations" (
        "id"             SERIAL PRIMARY KEY,
        "assessment_id"  integer NOT NULL,
        "lang"           character varying(8) NOT NULL DEFAULT 'ka',
        "status"         character varying(16) NOT NULL DEFAULT 'running',
        "payload"        jsonb,
        "warnings"       jsonb NOT NULL DEFAULT '[]',
        "model"          character varying(64),
        "prompt_version" character varying(32),
        "prompt_sha"     character varying(32),
        "input_tokens"   integer NOT NULL DEFAULT 0,
        "output_tokens"  integer NOT NULL DEFAULT 0,
        "cost_cents"     integer NOT NULL DEFAULT 0,
        "error"          text,
        "created_at"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "finished_at"    TIMESTAMP WITH TIME ZONE
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "ux_ai_translations_assessment_lang"
         ON "ai_translations" ("assessment_id", "lang")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_ai_translations_assessment"
         ON "ai_translations" ("assessment_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_ai_translations_status"
         ON "ai_translations" ("status")`,
    );

    await queryRunner.query(
      `ALTER TABLE "ai_assessments" ADD COLUMN IF NOT EXISTS "prompt_sha" character varying(32)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_assessments" DROP COLUMN IF EXISTS "prompt_sha"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_translations"`);
  }
}
