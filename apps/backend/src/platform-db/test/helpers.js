'use strict';
/* Shared tests. Runs on the GPU host only (the stage cluster). Passwords are read by parsing the mode-600 env file
   into memory; they are never printed, logged or put on a command line. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ENV_FILE = process.env.STAGE_PG_ENV || path.join(os.homedir(), 'platform', 'env', 'stage-pg.env');
const HOST = process.env.P11_PG_HOST || '127.0.0.1';
const PORT = Number(process.env.P11_PG_PORT || 5434);
const PW_KEYS = {
  vin_core: 'STAGE_PG_VIN_CORE_PASSWORD',
  vin_models: 'STAGE_PG_VIN_MODELS_PASSWORD',
  vin_batch: 'STAGE_PG_VIN_BATCH_PASSWORD',
  vin_backup: 'STAGE_PG_VIN_BACKUP_PASSWORD',
};

let cache = null;
function passwords() {
  if (cache) return cache;
  const st = fs.statSync(ENV_FILE);
  if ((st.mode & 0o777) !== 0o600) throw new Error(`${ENV_FILE} must be mode 600`);
  const map = {};
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m) map[m[1]] = m[2];
  }
  cache = map;
  return map;
}

/** A connected pg.Client for a platform role. */
async function connectAs(role, database) {
  const { Client } = require('pg');
  const key = PW_KEYS[role];
  if (!key) throw new Error(`no password key for role ${role}`);
  const password = passwords()[key];
  if (!password) throw new Error(`${key} is empty in the stage env file`);
  const c = new Client({ host: HOST, port: PORT, user: role, password, database, application_name: `p11-test-${role}` });
  await c.connect();
  return c;
}

/** Runs the promise and returns the SQLSTATE of its failure, or null when it succeeded. */
async function sqlstate(promise) {
  try {
    await promise;
    return null;
  } catch (e) {
    return e.code || `no-code:${e.message}`;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { connectAs, sqlstate, sleep, HOST, PORT };

/** The password of a platform role. For in-process use only (never print it). */
function passwordFor(role) {
  const key = PW_KEYS[role];
  if (!key || !passwords()[key]) throw new Error(`no password for role ${role}`);
  return passwords()[key];
}
module.exports.passwordFor = passwordFor;
