'use strict';
/* Child process of module.test.js: boots the module the way main.ts does (abortOnError true). Success prints BOOT_OK and exits 0;
   a failed migration or contract check makes Nest abort the process, which is exactly what "the service does not boot" means. */
const { boot } = require('./nest-boot');
const env = JSON.parse(process.env.P11_CHILD_ENV || '{}');
boot(process.env.P11_CHILD_ROLE, process.env.P11_CHILD_DB, env, true).then(
  async (app) => {
    console.log('BOOT_OK');
    await app.close();
    process.exit(0);
  },
  (e) => {
    console.error(`BOOT_REJECTED: ${e && e.message}`);
    process.exit(3);
  },
);
