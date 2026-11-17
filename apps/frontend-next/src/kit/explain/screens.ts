/**
 * Registry SCREENS ids -> routes (spec section 5.4). The registry keeps its ids when the
 * routes change; this map is the only place that knows both.
 *
 * Old ids (the tab ids of the first layout) and the new ones WP7 adds (dl.car, dl.market,
 * dl.signals, dl.learn.*) both resolve. `vo.*` are VIN Oracle screens; `monitor.*` are the
 * engineer dashboards, which are not linked from either app's nav.
 */
export interface ScreenTarget {
  app: 'dl' | 'vo' | 'ops';
  /** Hash path inside that app, e.g. '/car'. Absent: the screen has no route of its own. */
  path?: string;
}

export const SCREEN_ROUTES: Record<string, ScreenTarget> = {
  // new ids (WP7)
  'dl.car': { app: 'dl', path: '/car' },
  'dl.car.model': { app: 'dl', path: '/car' },
  'dl.market': { app: 'dl', path: '/market' },
  'dl.market.segment': { app: 'dl', path: '/market' },
  'dl.signals': { app: 'dl', path: '/signals' },
  'dl.learn': { app: 'dl', path: '/learn' },
  'dl.learn.home': { app: 'dl', path: '/learn' },
  'dl.learn.methods': { app: 'dl', path: '/learn/methods' },
  'dl.learn.words': { app: 'dl', path: '/learn/words' },
  'dl.learn.test': { app: 'dl', path: '/learn/test' },
  'dl.learn.ai': { app: 'dl', path: '/learn/ai' },
  'dl.learn.record': { app: 'dl', path: '/learn/record' },
  'dl.learn.data': { app: 'dl', path: '/learn/data' },
  'dl.learn.walk': { app: 'dl', path: '/learn/walk' },
  'dl.learn.calc': { app: 'dl', path: '/learn/calc' },
  // old tab ids, still in the registry
  'dl.unit': { app: 'dl', path: '/car' },
  'dl.price': { app: 'dl', path: '/car' },
  'dl.decide': { app: 'dl', path: '/car' },
  'dl.vin': { app: 'dl', path: '/car' },
  'dl.volume': { app: 'dl', path: '/learn/record' },
  'dl.trends': { app: 'dl', path: '/signals' },
  'dl.ai': { app: 'dl', path: '/learn/ai' },
  // VIN Oracle and the engineer pages
  'vo.car': { app: 'vo', path: '/' },
  'vo.prices': { app: 'vo', path: '/' },
  'monitor.outcomes': { app: 'ops' },
};

export function screenRoute(id: string): ScreenTarget | null {
  if (SCREEN_ROUTES[id]) return SCREEN_ROUTES[id];
  if (id.startsWith('dl.learn.')) return { app: 'dl', path: '/learn/' + id.slice('dl.learn.'.length) };
  return null;
}

/** The registry screen id for a Demand Lab hash path, for the header "?" sheet. */
export function screenForPath(path: string[]): string {
  const [a, b] = path;
  // Registry ids per WP7's SCREENS (each has its own screen_guide).
  if (a === 'market') return b === 'segment' || b === 'model' ? 'dl.market.segment' : 'dl.market';
  if (a === 'signals') return 'dl.signals';
  if (a === 'learn') return b ? `dl.learn.${b === 'term' ? 'words' : b}` : 'dl.learn.home';
  if (a === 'car' && b === 'model') return 'dl.car.model';
  return 'dl.car';
}
