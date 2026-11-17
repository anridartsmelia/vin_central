import type { FeatureRoute } from '../../shell/registry';

/**
 * vin-central's Dealers tab: one page that reads its own sub-path.
 *
 *   #/dealers                 the list
 *   #/dealers/<id>            a dealer: profile, recommendations, lots, brief, peers, risks
 *   #/dealers/unit/<unit>     who buys a model
 *   #/dealers/segments        dealer groups
 *   #/dealers/eval            how good the recommendations are
 *
 * Roles as in vin-central and the backend (@Roles superadmin, admin, expert): expert and up.
 * Staff logins are hidden below admin in the screens (D7). The Dealers menu entry is the shell's
 * built-in (#/dealers, gate dealers.list).
 */
const routes: FeatureRoute[] = [
  { pattern: '/dealers/*', page: () => import('./Page'), key: 'vc-dealers', area: 'dealers', minRole: 'expert' },
];
export default routes;
