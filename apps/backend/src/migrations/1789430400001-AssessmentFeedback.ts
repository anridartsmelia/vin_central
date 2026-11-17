import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reviewer feedback on AI assessments — the first step of the improvement loop.
 *
 * `assessment_feedback` is append-only: a reviewer who changes their mind
 * writes another row, and the current state is the newest row per
 * (assessment, target, reviewer). No UPDATE, no DELETE, so the sequence of
 * opinions stays readable — which is the whole point of collecting them.
 */
export class AssessmentFeedback1789430400001 implements MigrationInterface {
  name = 'AssessmentFeedback1789430400001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "assessment_feedback" (
        "id"             SERIAL PRIMARY KEY,
        "assessment_id"  integer NOT NULL,
        "vin"            character varying(32) NOT NULL,
        "target_path"    text NOT NULL,
        "section_key"    character varying(48) NOT NULL,
        "target_kind"    character varying(16) NOT NULL,
        "target_value"   jsonb,
        "verdict"        character varying(16) NOT NULL,
        "defect"         character varying(32),
        "comment"        text,
        "lang"           character varying(8) NOT NULL DEFAULT 'en',
        "origin"         character varying(16) NOT NULL DEFAULT 'explicit',
        "reviewer_email" character varying(190) NOT NULL,
        "reviewer_role"  character varying(32),
        "prompt_version" character varying(32),
        "prompt_sha"     character varying(32),
        "model"          character varying(64),
        "created_at"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "ix_assessment_feedback_assessment"
         ON "assessment_feedback" ("assessment_id", "target_path")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "ix_assessment_feedback_reviewer"
         ON "assessment_feedback" ("assessment_id", "reviewer_email")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "ix_assessment_feedback_section"
         ON "assessment_feedback" ("section_key", "verdict")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_assessment_feedback_vin"
         ON "assessment_feedback" ("vin")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "assessment_reviews" (
        "id"                SERIAL PRIMARY KEY,
        "assessment_id"     integer NOT NULL,
        "vin"               character varying(32) NOT NULL,
        "reviewer_email"    character varying(190) NOT NULL,
        "reviewer_role"     character varying(32),
        "status"            character varying(16) NOT NULL DEFAULT 'draft',
        "sections_reviewed" jsonb NOT NULL DEFAULT '[]',
        "note"              text,
        "corrected_verdict" character varying(32),
        "submitted_at"      TIMESTAMP WITH TIME ZONE,
        "created_at"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at"        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "ux_assessment_reviews_one_per_reviewer"
         ON "assessment_reviews" ("assessment_id", "reviewer_email")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_assessment_reviews_assessment"
         ON "assessment_reviews" ("assessment_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_assessment_reviews_vin"
         ON "assessment_reviews" ("vin")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "assessment_reviews"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "assessment_feedback"`);
  }
}
