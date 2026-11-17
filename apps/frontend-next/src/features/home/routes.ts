import type { FeatureRoute } from '../../shell/registry';

/**
 * #/home: the start page. It names each role's main page first (expert: Car; admin and
 * super administrator: Admin, else Ops), shows how old the data is, and lists the rest of
 * what the role may open. #/ itself is redirected by kit/route.ts (HOME); pointing HOME at
 * '/home' makes this the landing page.
 *
 * #/about: "About this demo": what is live and what is switched off (scrapers, paid keys,
 * nightly refresh), with live checks where the server can say.
 */
const routes: FeatureRoute[] = [
  { pattern: '/home', page: () => import('./HomePage'), key: 'home', area: 'car' },
  // No header entry: the header row is already full at 1280 px (it clipped Admin). The page is
  // reached from the start page's tile and from the freshness banner's link.
  { pattern: '/about', page: () => import('./AboutPage'), key: 'about', area: 'learn' },
];
export default routes;
