import type { FeatureRoute } from '../../shell/registry';

/**
 * Proof route: #/vc-sample renders a vin-central component through
 * src/legacy/vc (VcScope, adapted client, auth and language bridges). Delete this folder and
 * src/legacy/vc/sample/ once real screens are ported.
 */
// The proof route is switched off for the shared demo. Restore the entry below to bring it back.
// { pattern: '/vc-sample', page: () => import('../../legacy/vc/sample/VcSamplePage'), key: 'vc-sample', area: 'admin', minRole: 'expert' }
const routes: FeatureRoute[] = [];
export default routes;
