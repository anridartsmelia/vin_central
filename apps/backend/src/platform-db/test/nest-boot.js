'use strict';
/* Boots PlatformDbModule as a Nest application context (no HTTP server) for the module tests. */
const path = require('path');
require('reflect-metadata');
const { passwordFor, HOST, PORT } = require('./helpers');

const DIST = path.join(__dirname, '..', '..', '..', 'dist');
const { PlatformDbModule } = require(path.join(DIST, 'platform-db', 'index.js'));
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ConfigModule } = require('@nestjs/config');
const { TypeOrmModule } = require('@nestjs/typeorm');

/** env: extra environment for the boot (undefined deletes a variable). abortOnError defaults to true, as in main.ts: a failure aborts. */
async function boot(role, database, env = {}, abortOnError = true) {
  const pw = passwordFor(role);
  const saved = {};
  const set = { DATABASE_URL: `postgres://${role}:${encodeURIComponent(pw)}@${HOST}:${PORT}/${database}`, ...env };
  for (const [k, v] of Object.entries(set)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  class TestAppModule {}
  Module({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      TypeOrmModule.forRoot({ type: 'postgres', host: HOST, port: PORT, username: role, password: pw, database, entities: [], synchronize: false, migrationsRun: false }),
      PlatformDbModule,
    ],
  })(TestAppModule);
  try {
    return await NestFactory.createApplicationContext(TestAppModule, { logger: ['error'], abortOnError });
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}
module.exports = { boot };
