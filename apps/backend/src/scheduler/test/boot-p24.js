'use strict';
// Starts the API the way main.ts does, with the SchedulerModule added to the AppModule (the integration step has not registered it
// in app.module.ts yet, and this package may not edit that file). Used by tools/ci/p24/api.sh for the stage end-to-end run:
//   node src/scheduler/test/boot-p24.js        (needs `nest build` first; environment as for `node dist/main.js`)
// It is NOT part of the product: after the integration step main.js does the same by itself.
require('reflect-metadata');
const path = require('path');
const { Logger, Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const dist = (p) => require(path.join(__dirname, '..', '..', '..', 'dist', p));
const { AppModule } = dist('app.module');
const { SchedulerModule } = dist('scheduler/scheduler.module');
const { configureApp } = dist('common/configure-app');

class P24App {}
Module({ imports: [AppModule, SchedulerModule] })(P24App);

async function bootstrap() {
  const app = await NestFactory.create(P24App, { bodyParser: false });
  configureApp(app);
  const port = Number(process.env.PORT || 3101);
  const host = (process.env.HOST || '127.0.0.1').trim();
  if (host !== '127.0.0.1') throw new Error('the P2.4 test API listens on 127.0.0.1 only');
  await app.listen(port, host);
  Logger.log(`P2.4 test API (AppModule + SchedulerModule) on http://${host}:${port}/api`, 'Bootstrap');
}
bootstrap().catch((err) => {
  Logger.error(`Failed to start: ${err instanceof Error ? err.message : String(err)}`, undefined, 'Bootstrap');
  process.exit(1);
});
