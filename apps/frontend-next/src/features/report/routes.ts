import type { FeatureRoute } from '../../shell/registry';

/**
 * The VIN report lives inside the Car page (decision D22: the Car page IS the Full VIN report):
 *   #/car/vin/<VIN>?r=<id>   the answer and its report (features/car/CarPage + CarReport.tsx)
 *   #/car/report/<id>        a report by number: opens its car with ?r=<id>
 *   #/car/reports            My reports, inside the Car area
 * The old #/report, #/report/<id> and #/report/list addresses redirect there (ReportPage). No menu
 * entry of its own: the menu has one Car entry.
 */
const routes: FeatureRoute[] = [
  // First: tests/report.test.ts reads routes[0] as the old one-pattern address.
  { pattern: '/report/:id?', page: () => import('./ReportPage'), key: 'report-redirect', area: 'car', minRole: 'expert' },
  { pattern: '/car/reports', page: () => import('../car/CarPage'), key: 'car', area: 'car', minRole: 'expert' },
  { pattern: '/car/report/:id', page: () => import('../car/CarPage'), key: 'car', area: 'car', minRole: 'expert' },
];
export default routes;
