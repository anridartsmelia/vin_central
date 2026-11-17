/* tools/demo/demo-main.js - the entry point of the DEMO Nest process (copied into every frozen release as api/demo-main.js).
 *
 * It is apps/backend/src/main.ts (same module, same configureApp, same logger, same listen) plus ONE option: native HTTPS.
 *   TLS_CERT_FILE and TLS_KEY_FILE set (both, readable)  -> Nest serves HTTPS with that certificate (go-live.sh --tls-cert/--tls-key)
 *   neither set                                           -> plain HTTP, exactly as main.ts
 *   only one set, or unreadable                           -> refuses to start (no silent fall back to HTTP)
 * HOST must be set (the demo launcher always sets it); 0.0.0.0 and :: are refused unless DEMO_ALLOW_ALL_INTERFACES=1 (go-live.sh --all-interfaces).
 * DEMO_SELF_PORT set (the launcher sets it on a network bind or with TLS) -> also plain http on 127.0.0.1:<it>, for the chat's own calls.
 * It never prints a key, a certificate or an environment value.
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const { NestFactory } = require('@nestjs/core');
const { Logger } = require('@nestjs/common');
const { ConfigService } = require('@nestjs/config');

const dist = path.join(__dirname, 'dist');
const { AppModule } = require(path.join(dist, 'app.module'));
const { configureApp } = require(path.join(dist, 'common', 'configure-app'));
let JsonLogger = null;
try { ({ JsonLogger } = require(path.join(dist, 'health', 'json-logger'))); } catch (_) { JsonLogger = null; }

function tlsOptions() {
  const cert = (process.env.TLS_CERT_FILE || '').trim();
  const key = (process.env.TLS_KEY_FILE || '').trim();
  if (!cert && !key) return undefined;
  if (!cert || !key) throw new Error('TLS_CERT_FILE and TLS_KEY_FILE must be set together');
  try {
    return { cert: fs.readFileSync(cert), key: fs.readFileSync(key) };
  } catch (e) {
    throw new Error(`cannot read the TLS certificate or key (${e && e.code ? e.code : 'error'})`);
  }
}

async function bootstrap() {
  const host = (process.env.HOST || '').trim();
  if (!host) throw new Error('HOST is not set (the demo launcher sets it; 127.0.0.1 unless go-live.sh chose an interface)');
  if ((host === '0.0.0.0' || host === '::') && process.env.DEMO_ALLOW_ALL_INTERFACES !== '1') {
    throw new Error('HOST is a wildcard address; the demo binds one interface (go-live.sh --all-interfaces to override)');
  }
  const httpsOptions = tlsOptions();
  const json = (process.env.LOG_FORMAT || '').trim().toLowerCase() === 'json' && JsonLogger;
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: json ? new JsonLogger() : undefined,
    ...(httpsOptions ? { httpsOptions } : {}),
  });
  configureApp(app);
  const config = app.get(ConfigService);
  const port = Number(config.get('PORT', 8080));
  await app.listen(port, host);
  Logger.log(`vin-central DEMO backend on ${httpsOptions ? 'https' : 'http'}://${host}:${port}/api`, 'Bootstrap');
  // The chat assistant's tools call this API as the signed-in user over plain http on loopback (ASSISTANT_SELF_URL). On a network bind or with
  // our own TLS nothing answers there, so the launcher sets DEMO_SELF_PORT and the same app also listens on 127.0.0.1:<that port>, http, loopback only.
  const selfRaw = (process.env.DEMO_SELF_PORT || '').trim();
  if (selfRaw) {
    const selfPort = Number(selfRaw);
    if (!Number.isInteger(selfPort) || selfPort < 1024 || selfPort > 65535 || selfPort === port) throw new Error('DEMO_SELF_PORT is not a usable port');
    const self = http.createServer(app.getHttpAdapter().getInstance());
    await new Promise((resolve, reject) => {
      self.once('error', reject);
      self.listen(selfPort, '127.0.0.1', resolve);
    });
    Logger.log(`loopback listener for the chat's own calls on http://127.0.0.1:${selfPort}`, 'Bootstrap');
  }
}

bootstrap().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  Logger.error(`Failed to start: ${message}`, undefined, 'Bootstrap');
  process.exit(1);
});
