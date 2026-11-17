/**
 * The stub server's test users (e2e/stub-server.mjs). Fixtures of the browser tests: the
 * passwords are made up for this file and open nothing anywhere.
 */
export const USERS = [
  { id: 1, email: 'expert@stub.test', password: 'stub-pw-expert', name: 'Test Expert', role: 'expert' },
  { id: 2, email: 'admin@stub.test', password: 'stub-pw-admin', name: 'Test Admin', role: 'admin' },
  { id: 3, email: 'root@stub.test', password: 'stub-pw-root', name: null, role: 'superadmin' },
];

/** The golden Camry of the baseline (docs/contracts, ~/platform/baseline/routes/vinprice.json). */
export const GOLDEN_VIN = '4T1BF1FK2EU336816';
