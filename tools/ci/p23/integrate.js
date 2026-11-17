'use strict';
// tools/ci/p23/integrate.js - the edit the INTEGRATOR makes to apps/backend/src/app.module.ts for P2.3, as a script, so that the
// verification can apply it to a scratch COPY (HOST ONLY, never to the laptop file) and prove that the hand-off lines are enough.
//
//   node integrate.js <path to a copy of app.module.ts>
//
// Three changes, nothing else:
//   1. the import of the old two-route HealthController is replaced by the imports of AuditModule, OpsModule and HealthModule
//   2. `controllers: [HealthController],` is removed (HealthModule owns /api/health/* now)
//   3. AuditModule, OpsModule, HealthModule are added to imports, at the marked slot after DealersModule
// It stops with a message (exit 1) if an anchor is not where it expects, and does nothing (exit 0) when it was applied before.
const fs = require('fs');

const file = process.argv[2];
if (!file) { console.error('usage: node integrate.js <app.module.ts copy>'); process.exit(2); }
let src = fs.readFileSync(file, 'utf8');
// (the comment slot of app.module.ts names HealthModule too, so look for the import statement, not the word)
if (/import \{ HealthModule \} from/.test(src)) { console.log('integrate: already applied'); process.exit(0); }

const IMPORT_OLD = "import { HealthController } from './health/health.controller';\n";
const IMPORT_NEW =
  "import { AuditModule } from './audit/audit.module';\n" +
  "import { OpsModule } from './ops/ops.module';\n" +
  "import { HealthModule } from './health/health.module';\n";
const CONTROLLERS = '  controllers: [HealthController],\n';
const SLOT = /^(\s*)DealersModule,\n/m;

for (const [name, ok] of [['the HealthController import', src.includes(IMPORT_OLD)], ['the controllers line', src.includes(CONTROLLERS)], ['the DealersModule entry of imports', SLOT.test(src)]]) {
  if (!ok) { console.error(`integrate: cannot find ${name} in ${file}; edit app.module.ts by hand with the lines of apps/backend/src/health/README.md`); process.exit(1); }
}
src = src.replace(IMPORT_OLD, IMPORT_NEW);
src = src.replace(CONTROLLERS, '');
src = src.replace(SLOT, (m, indent) => `${m}${indent}AuditModule,\n${indent}OpsModule,\n${indent}HealthModule,\n`);
fs.writeFileSync(file, src);
console.log('integrate: applied (AuditModule, OpsModule, HealthModule registered, HealthController removed)');
