import type { FeatureRoute, FeatureRoutesModule } from '../../shell/registry';
import { OLD_ADDRESSES } from './table';

/**
 * Old addresses (table.ts) as registry routes. Each one opens a tiny page that replaces the
 * history entry with the new address, so Back does not bounce through the old one.
 *
 * A pattern that another feature folder claims is left out here: the registry throws on a
 * doubled pattern, and the real page must win over a redirect. The other folders' routes.ts are
 * read through the same glob the registry uses (this file excluded, so it does not import itself).
 */
const OTHERS = import.meta.glob<FeatureRoutesModule>(['../*/routes.ts', '!**/redirects/routes.ts'], { eager: true });

const claimed = new Set<string>();
for (const [from, mod] of Object.entries(OTHERS)) {
  if (from.includes('/redirects/')) continue;
  const list = mod.default ?? mod.routes ?? [];
  if (Array.isArray(list)) for (const r of list) if (r && typeof r.pattern === 'string') claimed.add(r.pattern);
}

const routes: FeatureRoute[] = OLD_ADDRESSES
  .filter((a) => !claimed.has(a.pattern))
  .map((a) => ({
    pattern: a.pattern,
    page: () => import('./RedirectPage'),
    key: 'redirect-old-address',
    // Every role may follow an old link; the page it lands on applies its own role gate.
    area: 'car' as const,
  }));

export default routes;
