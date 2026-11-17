import type { FeatureRoute } from '../../shell/registry';

/**
 * Vin-central's AI guarantee decision.
 *   #/car/vin/<VIN>/ai  one car's decision (every signed-in role, as the drawer's AI block was)
 *   #/car/ai            every assessment, cost and feedback (admin and up, as Admin -> AI was)
 */
const routes: FeatureRoute[] = [
  {
    pattern: '/car/vin/:vin/ai',
    page: () => import('./Page'),
    key: 'vc-ai',
    area: 'car',
  },
  {
    pattern: '/car/ai',
    page: () => import('./ListPage'),
    key: 'vc-ai-list',
    area: 'car',
    minRole: 'admin',
  },
];
export default routes;
