import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './common/configure-app';
import { JsonLogger } from './health/json-logger';

async function bootstrap() {
  // bodyParser: false because configureApp installs the body parsers itself (1 MB, 50 MB for worker complete).
  // LOG_FORMAT=json: the lines Nest writes while it boots are JSON too (HealthModule does the same for the rest of the run).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: (process.env.LOG_FORMAT ?? '').trim().toLowerCase() === 'json' ? new JsonLogger() : undefined,
  });
  // Request id, CORS (exact origins), cookie-parser, body limits, validation, shutdown hooks, global prefix.
  configureApp(app);

  const config = app.get(ConfigService);
  const port = config.get<number>('PORT', 3001);
  // Which interface to listen on. The default stays 0.0.0.0 so the Kubernetes
  // image (which has no HOST set and is reached over the pod network) behaves
  // exactly as before. On the GPU host the start line sets HOST=127.0.0.1, so
  // the API is reachable only through the ssh tunnel. '::' is deliberately not
  // special-cased here and is not an acceptable value on the host.
  const host = (config.get<string>('HOST', '0.0.0.0') || '0.0.0.0').trim() || '0.0.0.0';
  await app.listen(port, host);
  Logger.log(`vin-central backend on http://${host}:${port}/api`, 'Bootstrap');
}

// A boot failure (a missing JWT_SECRET, an unreachable database) must end the
// process with a non-zero status and one readable line, not an unhandled
// rejection that some runtimes report as success.
bootstrap().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  Logger.error(`Failed to start: ${message}`, undefined, 'Bootstrap');
  process.exit(1);
});
