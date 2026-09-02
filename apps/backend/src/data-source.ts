import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
import { DataSource } from 'typeorm';
import { ENTITIES } from './entities';

/**
 * DataSource for the TypeORM CLI only (generate/run/revert migrations).
 * The running app builds its own connection in app.module.ts.
 *
 *   npm run migration:generate -- src/migrations/AddSomething
 *   npm run migration:run
 *   npm run migration:revert
 */
loadEnv();

export default new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL,
  entities: ENTITIES,
  migrations: ['src/migrations/*.ts'],
  synchronize: false,
});
