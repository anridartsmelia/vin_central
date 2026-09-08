import { MigrationInterface, QueryRunner } from "typeorm";

export class CarfaxText1788780947166 implements MigrationInterface {
    name = 'CarfaxText1788780947166'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "carfax_reports" ADD COLUMN IF NOT EXISTS "text" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "carfax_reports" DROP COLUMN IF EXISTS "text"`);
    }

}
