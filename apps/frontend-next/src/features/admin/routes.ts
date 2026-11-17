import type { FeatureRoute } from '../../shell/registry';

/**
 * vin-central's admin area. One page component, one address per
 * section, so moving between sections keeps the page mounted (same key).
 *
 * Roles follow vin-central and the backend: every section is admin and up, except Collect a VIN,
 * which every role could use in vin-central (POST /collect/submit is open to experts).
 * The Admin menu entry itself is the shell's built-in (#/admin, gate users.list).
 */
const page = () => import('./Page');
const ADMIN_ONLY = ['users', 'settings', 'spend', 'workers', 'discovery', 'layout', 'tools', 'activity', 'history'];

const routes: FeatureRoute[] = [
  { pattern: '/admin', page, key: 'vc-admin', area: 'admin', minRole: 'admin' },
  ...ADMIN_ONLY.map((s): FeatureRoute => ({ pattern: `/admin/${s}`, page, key: 'vc-admin', area: 'admin', minRole: 'admin' })),
  { pattern: '/admin/collect', page, key: 'vc-admin', area: 'admin', minRole: 'expert' },
];
export default routes;
