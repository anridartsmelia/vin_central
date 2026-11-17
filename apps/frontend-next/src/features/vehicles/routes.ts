import type { FeatureRoute } from '../../shell/registry';

/**
 * Vin-central's Vehicles tab and its VehicleDrawer.
 *   #/car/list            collected cars (7,931 on stage), recent lookups, search, source filters
 *   #/car/list/<VIN>      the same, with that car's drawer open
 *   #/car/vin/<VIN>/facts "Facts and sources" of one car (the drawer), linked from the Car page
 * Every signed-in role, as in vin-central (the Vehicles tab had no role gate).
 */
const routes: FeatureRoute[] = [
  {
    pattern: '/car/list/:vin?',
    page: () => import('./Page'),
    key: 'vc-vehicles',
    area: 'car',
    menu: { label: 'All cars', href: '#/car/list', order: 20 },
  },
  {
    pattern: '/car/vin/:vin/facts',
    page: () => import('./FactsPage'),
    key: 'vc-facts',
    area: 'car',
  },
];
export default routes;
