import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1788336536962 implements MigrationInterface {
    name = 'InitialSchema1788336536962'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "users" ("id" SERIAL NOT NULL, "email" character varying(190) NOT NULL, "password_hash" character varying(200) NOT NULL, "name" character varying(120), "role" character varying(16) NOT NULL DEFAULT 'expert', "is_active" boolean NOT NULL DEFAULT true, "last_login_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_97672ac88f789774dd47f7c8be" ON "users" ("email") `);
        await queryRunner.query(`CREATE TABLE "vehicles" ("vin" character varying(32) NOT NULL, "year" integer, "make" character varying(64), "model" character varying(128), "mileage" character varying(64), "primary_damage" character varying(128), "market_value" character varying(64), "gathering_status" character varying(16) NOT NULL DEFAULT 'pending', "gathering_updated_at" TIMESTAMP WITH TIME ZONE, "first_seen" TIMESTAMP NOT NULL DEFAULT now(), "last_updated" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_8288ce015b69c5856cf54e07a67" PRIMARY KEY ("vin"))`);
        await queryRunner.query(`CREATE TABLE "vehicle_attributes" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "name" character varying(64) NOT NULL, "value" text, "unit" character varying(32), "field_kind" character varying(16) NOT NULL, "source" character varying(32) NOT NULL, "source_row_id" integer, "observed_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "uq_attr_vin_name_source" UNIQUE ("vin", "name", "source"), CONSTRAINT "PK_0be1a626c94fde1ddf04e6c58f8" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_bab27dc78a38de577b8e71fcad" ON "vehicle_attributes" ("vin") `);
        await queryRunner.query(`CREATE INDEX "IDX_168c303a9bc0edf16c10647148" ON "vehicle_attributes" ("vin", "name") `);
        await queryRunner.query(`CREATE TABLE "copart_lots" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "lot_number" character varying(32), "year" integer, "make" character varying(64), "model" character varying(128), "title_code" character varying(128), "damage" character varying(128), "odometer" character varying(64), "current_bid" character varying(64), "est_retail_value" character varying(64), "sale_date" character varying(64), "sale_name" character varying(128), "lot_url" text, "raw" jsonb NOT NULL, "imported_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "uq_copart_vin_lot" UNIQUE ("vin", "lot_number"), CONSTRAINT "PK_f3dd4aa203758a700271b0b493a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_be444e1f275bfd8c8b69156f21" ON "copart_lots" ("vin") `);
        await queryRunner.query(`CREATE TABLE "iaai_lots" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "stock_number" character varying(32), "year" integer, "make" character varying(64), "model" character varying(128), "series" character varying(128), "branch" character varying(128), "title_document" character varying(128), "primary_damage" character varying(128), "secondary_damage" character varying(128), "odometer" character varying(64), "auction_date" character varying(64), "raw" jsonb NOT NULL, "imported_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "uq_iaai_vin_stock" UNIQUE ("vin", "stock_number"), CONSTRAINT "PK_eee0f3efeea58b4765f04b24d40" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_9748b6bac806ac4c1100a81229" ON "iaai_lots" ("vin") `);
        await queryRunner.query(`CREATE TABLE "apiauctions_records" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "auction_name" character varying(64), "lot_number" character varying(32), "current_bid" integer, "record_count" integer NOT NULL DEFAULT '0', "photo_count" integer NOT NULL DEFAULT '0', "raw" jsonb NOT NULL, "fetched_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_80676dabda0bf1f67ceca65afb8" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_5a1780257bf3aba1313680c545" ON "apiauctions_records" ("vin") `);
        await queryRunner.query(`CREATE TABLE "nhtsa_decodes" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "error_code" character varying(16), "body_class" character varying(128), "displacement_l" character varying(32), "drive_type" character varying(64), "fuel_type" character varying(64), "plant_country" character varying(128), "raw" jsonb NOT NULL, "fetched_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_d9003babb61be6ae9f7443cab44" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_47358975b3017834140411f28a" ON "nhtsa_decodes" ("vin") `);
        await queryRunner.query(`CREATE TABLE "carfax_reports" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "status" character varying(32) NOT NULL, "file_path" text, "fetched_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_a2276470178c073e92ec5c91e52" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_f5e26c17d9ecd5ff812e6f37bc" ON "carfax_reports" ("vin") `);
        await queryRunner.query(`CREATE TABLE "autohelperbot_records" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "url" text, "photo_count" integer NOT NULL DEFAULT '0', "raw" jsonb NOT NULL, "fetched_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_343912e9e56c99d140c58c6e2d5" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_52136ae9c57c98168d61ceeea2" ON "autohelperbot_records" ("vin") `);
        await queryRunner.query(`CREATE TABLE "collection_runs" ("id" SERIAL NOT NULL, "source" character varying(32) NOT NULL, "vin" character varying(32), "status" character varying(16) NOT NULL, "message" text, "details" jsonb, "started_at" TIMESTAMP NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_8f6ea6aca75e52f42c84f657c8a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_80892044c6018caf55bcdd818a" ON "collection_runs" ("source") `);
        await queryRunner.query(`CREATE TABLE "myauto_listings" ("car_id" bigint NOT NULL, "vin_prefix" character varying(24), "year" integer, "make" character varying(64), "model" character varying(128), "price_usd" numeric(12,2), "predicted_price" numeric(12,2), "run_km" integer, "engine_volume" integer, "hp" integer, "customs_passed" boolean, "is_auction" boolean, "dealer_title" character varying(190), "order_date" character varying(32), "url" text, "raw" jsonb NOT NULL, "first_seen" TIMESTAMP NOT NULL DEFAULT now(), "last_seen" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_369199fd81d6e58b649e1e2c6ae" PRIMARY KEY ("car_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_b638d1b08d95c390b0696de856" ON "myauto_listings" ("vin_prefix") `);
        await queryRunner.query(`CREATE TABLE "gathering_jobs" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "source" character varying(32) NOT NULL, "status" character varying(16) NOT NULL DEFAULT 'pending', "attempts" integer NOT NULL DEFAULT '0', "last_error" text, "run_id" integer, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_fc5b5288d137b205658f696df32" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_596ad9deaaedaf3abebe620063" ON "gathering_jobs" ("vin") `);
        await queryRunner.query(`CREATE INDEX "IDX_960abc90721c5321eb39680379" ON "gathering_jobs" ("run_id") `);
        await queryRunner.query(`CREATE INDEX "IDX_3a35a3cc28d25c4776b11c17af" ON "gathering_jobs" ("vin", "source") `);
        await queryRunner.query(`CREATE TABLE "vin_lookups" ("id" SERIAL NOT NULL, "user_id" integer NOT NULL, "vin" character varying(32) NOT NULL, "lookup_count" integer NOT NULL DEFAULT '1', "first_looked_up_at" TIMESTAMP NOT NULL DEFAULT now(), "last_looked_up_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "uq_lookup_user_vin" UNIQUE ("user_id", "vin"), CONSTRAINT "PK_6e8c1cc43fee23f45f40e3e1b0b" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_063308e754593b5aa07d3031b8" ON "vin_lookups" ("user_id") `);
        await queryRunner.query(`CREATE INDEX "IDX_e198486051d0e3516cfcb15f94" ON "vin_lookups" ("vin") `);
        await queryRunner.query(`CREATE TABLE "app_settings" ("key" character varying(64) NOT NULL, "value" jsonb NOT NULL, "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_975c2db59c65c05fd9c6b63a2ab" PRIMARY KEY ("key"))`);
        await queryRunner.query(`CREATE TABLE "spend_events" ("id" SERIAL NOT NULL, "source" character varying(32) NOT NULL, "vin" character varying(32), "cost_cents" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_4cc767f9f1fe3b6e73dba6bda7f" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_8fbd38bda0aec83a76738c18f3" ON "spend_events" ("source") `);
        await queryRunner.query(`CREATE INDEX "IDX_00d1f1d47e3f50de6b5f22fe8e" ON "spend_events" ("created_at") `);
        await queryRunner.query(`CREATE TABLE "discovery_candidates" ("id" SERIAL NOT NULL, "vin" character varying(32) NOT NULL, "source" character varying(16) NOT NULL, "lot_ref" character varying(32) NOT NULL, "year" integer, "make" character varying(64), "model" character varying(128), "damage" character varying(64), "odometer_km" integer, "price_usd" numeric(12,2), "status" character varying(16) NOT NULL DEFAULT 'new', "matched_on" jsonb, "found_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "uq_candidate_source_lot" UNIQUE ("source", "lot_ref"), CONSTRAINT "PK_1ee03cf75edc25efe82644720b0" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_2749da9406354e2bf733a37147" ON "discovery_candidates" ("vin") `);
        await queryRunner.query(`CREATE INDEX "IDX_84e4a96853050c6123be115dc7" ON "discovery_candidates" ("status") `);
        await queryRunner.query(`CREATE TABLE "scrape_jobs" ("id" SERIAL NOT NULL, "source" character varying(32) NOT NULL, "args" jsonb NOT NULL DEFAULT '{}', "status" character varying(16) NOT NULL DEFAULT 'pending', "trigger_type" character varying(16) NOT NULL DEFAULT 'manual', "requested_by" character varying(190), "worker_id" character varying(190), "message" text, "result" jsonb, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "claimed_at" TIMESTAMP WITH TIME ZONE, "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_715dc4010fbafb63b7b8893a98d" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_a6895e0f97dff0e1f6f41c95c2" ON "scrape_jobs" ("source") `);
        await queryRunner.query(`CREATE INDEX "IDX_277e1a580468b2453b8af1c467" ON "scrape_jobs" ("status") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_277e1a580468b2453b8af1c467"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_a6895e0f97dff0e1f6f41c95c2"`);
        await queryRunner.query(`DROP TABLE "scrape_jobs"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_84e4a96853050c6123be115dc7"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_2749da9406354e2bf733a37147"`);
        await queryRunner.query(`DROP TABLE "discovery_candidates"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_00d1f1d47e3f50de6b5f22fe8e"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_8fbd38bda0aec83a76738c18f3"`);
        await queryRunner.query(`DROP TABLE "spend_events"`);
        await queryRunner.query(`DROP TABLE "app_settings"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_e198486051d0e3516cfcb15f94"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_063308e754593b5aa07d3031b8"`);
        await queryRunner.query(`DROP TABLE "vin_lookups"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_3a35a3cc28d25c4776b11c17af"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_960abc90721c5321eb39680379"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_596ad9deaaedaf3abebe620063"`);
        await queryRunner.query(`DROP TABLE "gathering_jobs"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b638d1b08d95c390b0696de856"`);
        await queryRunner.query(`DROP TABLE "myauto_listings"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_80892044c6018caf55bcdd818a"`);
        await queryRunner.query(`DROP TABLE "collection_runs"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_52136ae9c57c98168d61ceeea2"`);
        await queryRunner.query(`DROP TABLE "autohelperbot_records"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_f5e26c17d9ecd5ff812e6f37bc"`);
        await queryRunner.query(`DROP TABLE "carfax_reports"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_47358975b3017834140411f28a"`);
        await queryRunner.query(`DROP TABLE "nhtsa_decodes"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_5a1780257bf3aba1313680c545"`);
        await queryRunner.query(`DROP TABLE "apiauctions_records"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_9748b6bac806ac4c1100a81229"`);
        await queryRunner.query(`DROP TABLE "iaai_lots"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_be444e1f275bfd8c8b69156f21"`);
        await queryRunner.query(`DROP TABLE "copart_lots"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_168c303a9bc0edf16c10647148"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_bab27dc78a38de577b8e71fcad"`);
        await queryRunner.query(`DROP TABLE "vehicle_attributes"`);
        await queryRunner.query(`DROP TABLE "vehicles"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_97672ac88f789774dd47f7c8be"`);
        await queryRunner.query(`DROP TABLE "users"`);
    }

}
