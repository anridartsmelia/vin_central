import type { FeatureRoute } from '../../shell/registry';

/**
 * Ops (interim): #/admin/ops (training monitor), #/admin/ops/outcomes, and
 * #/admin/ops/status (the native platform status; /queue and /snapshots open it too).
 * The two legacy pages are the Python app's rewritten HTML under /api/m/ops/legacy/*, shown in
 * an iframe; the status panel reads Nest's /api/ops/overview and /api/health/platform.
 * Admin and above, as the access policy says for ops.overview and ops.legacy_*.
 */
const routes: FeatureRoute[] = [
  {
    pattern: '/admin/ops/:tab?',
    page: () => import('./OpsPage'),
    key: 'ops',
    area: 'admin',
    minRole: 'admin',
    // UX refactor (spec section 1): no menu entry of its own any more; Ops is a tab of Admin (features/admin AdminHeader).
  },
];
export default routes;
