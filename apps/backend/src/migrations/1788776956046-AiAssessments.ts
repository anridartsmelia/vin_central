import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Idempotent on purpose. A deployment whose env omitted DB_SYNC ran with
 * TypeORM's synchronize enabled and created these objects without recording a
 * migration, which made this migration fail on every boot and took the service
 * down. IF NOT EXISTS lets the migration record itself against a schema that
 * already matches the entities it was generated from.
 */
export class AiAssessments1788776956046 implements MigrationInterface {
    name = 'AiAssessments1788776956046'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "ai_assessments" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'running', "steps" jsonb NOT NULL DEFAULT '[]', "verdict" character varying(32), "reason_codes" jsonb NOT NULL DEFAULT '[]', "doll_confidence" real, "guarantee" jsonb, "damage" jsonb, "photo_urls" jsonb NOT NULL DEFAULT '[]', "vehicle" text, "coverage" text, "model" character varying(64), "prompt_version" character varying(32), "input_tokens" integer NOT NULL DEFAULT '0', "output_tokens" integer NOT NULL DEFAULT '0', "cost_cents" integer NOT NULL DEFAULT '0', "requested_by" character varying(190), "error" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_8b00e9d3dba6ed6f302e1bc65a1" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_6330391dd454ba847ebdab938f" ON "ai_assessments" ("vin") `);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_4c3c7f053511b912aae902f5f0" ON "ai_assessments" ("status") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_4c3c7f053511b912aae902f5f0"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_6330391dd454ba847ebdab938f"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "ai_assessments"`);
    }

}
