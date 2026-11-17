import type { FeatureRoute } from '../../shell/registry';

/**
 * Vin-central's myauto.ge tab at #/market/listings.
 * Every signed-in role, as in vin-central; sync and ingest stay admin-only on the backend.
 */
const routes: FeatureRoute[] = [
  {
    pattern: '/market/listings',
    page: () => import('./Page'),
    key: 'vc-listings',
    area: 'market',
    menu: { label: 'myauto.ge', order: 30 },
  },
];
export default routes;
