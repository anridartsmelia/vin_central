'use strict';
// The STAGE entry verification: AppModule plus GatewayModule, booted exactly as main.ts boots AppModule. tools/ci/P2.1.sh copies
// this file over dist/main.js of the SCRATCH build context only (never into the repository's dist), so tools/stage/api.sh can start it with
// its usual `node dist/main.js`. The integration step makes this file unnecessary: it adds GatewayModule to AppModule's imports.
//
// One stand-in, for the stage run only: the tree holds a HealthController that needs HealthService which AppModule does not provide
// until the own integration. If HealthService exists, a global stub provides it, so this composition boots whatever state the other
// platform modules are in. The stub answers nothing the gateway tests use (they call /api/health/live, which needs no service).
require('reflect-metadata');
const { NestFactory } = require('@nestjs/core');
const { Module, Global, Logger } = require('@nestjs/common');
const { ConfigService } = require('@nestjs/config');
const { AppModule } = require('./app.module');
const { GatewayModule } = require('./gateway/gateway.module');
const { configureApp } = require('./common/configure-app');

const stubs = [];
try {
  const { HealthService } = require('./health/health.service');
  stubs.push({
    provide: HealthService,
    useValue: {
      ready: async () => ({ httpStatus: 200, body: { status: 'ok', stage_stub: true } }),
      platform: async () => ({ stage_stub: true }),
    },
  });
} catch (e) {
  if (e.code !== 'MODULE_NOT_FOUND') throw e;
}
class HealthStubModule {}
Global()(HealthStubModule);
Module({ providers: stubs, exports: stubs.map((s) => s.provide) })(HealthStubModule);

class StageModule {}
Module({ imports: [HealthStubModule, AppModule, GatewayModule] })(StageModule);

async function bootstrap() {
  const app = await NestFactory.create(StageModule, { bodyParser: false });
  configureApp(app);
  const config = app.get(ConfigService);
  const port = config.get('PORT', 3001);
  const host = (config.get('HOST', '0.0.0.0') || '0.0.0.0').trim() || '0.0.0.0';
  await app.listen(port, host);
  Logger.log(`stage gateway composition on http://${host}:${port}/api`, 'Bootstrap');
}
bootstrap().catch((err) => {
  Logger.error(`Failed to start: ${err instanceof Error ? err.message : String(err)}`, undefined, 'Bootstrap');
  process.exit(1);
});
