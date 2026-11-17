/** A fixture feature for tests/registry-glob.test.ts: what a screen's routes.ts looks like. Not part of the app. */
import type { FeatureRoute } from '../../../../src/shell/registry';

const routes: FeatureRoute[] = [
  { pattern: '/dealers', page: () => Promise.resolve({ default: () => null }), key: 'demo-dealers', area: 'dealers' },
  { pattern: '/admin/ops/*', page: () => Promise.resolve({ default: () => null }), key: 'demo-ops', area: 'admin' },
];
export default routes;
