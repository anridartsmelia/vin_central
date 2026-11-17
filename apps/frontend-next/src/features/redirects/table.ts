/**
 * Old addresses -> new ones (plan section 6 "Navigation").
 *
 * The shell already handles the empty path, the Demand Lab tab ids (#/unit, #/price, #/decide,
 * #/vin, #/volume, #/trends, #/ai: kit/route.ts REDIRECTS) and VIN Oracle's #/<VIN>
 * (shell/routes.tsx redirectTo). This table adds what those do not cover:
 *
 *   vin-central had no router (its tabs were React state), so a bookmark or a hand-typed link
 *   used the tab names: #/vehicles, #/myauto, #/collect, #/users, #/workers, ... and the admin
 *   sections #/admin/overview, #/admin/history, #/admin/ai. They land on the page that took the
 *   tab over.
 *   The old training monitor on :8600 (/ and /outcomes) lands on #/admin/ops[/outcomes].
 *   A VIN in a path (#/vin/<VIN>, #/vehicles/<VIN>, #/vehicle/<VIN>) lands on #/car/vin/<VIN>.
 *
 * Each entry lists CANDIDATES in order: the first one some page answers wins, so an old address
 * goes to the ported screen once it exists and to its area's start page until then.
 * A pattern another feature claims is dropped from the registry (routes.ts), never doubled.
 */

/** A 17-character VIN: letters and digits, no I, O or Q (same rule as shell/routes.tsx). */
export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;

export interface OldAddress {
  /** The old hash path, in registry pattern form. */
  pattern: string;
  /** Where to go, best first; `:vin` is replaced by the VIN in the old address. */
  to: string[];
}

export const OLD_ADDRESSES: readonly OldAddress[] = [
  // vin-central's four top tabs (App.tsx: vehicles | myauto | dealers | admin; dealers and admin keep their names)
  { pattern: '/vehicles', to: ['/car/vin/:vin', '/car/list', '/car'] },
  { pattern: '/vehicles/:vin', to: ['/car/vin/:vin', '/car/list', '/car'] },
  { pattern: '/vehicle/:vin', to: ['/car/vin/:vin', '/car/list', '/car'] },
  { pattern: '/myauto', to: ['/market/listings', '/market'] },
  { pattern: '/listings', to: ['/market/listings', '/market'] },
  // vin-central's feature panels, opened by name
  { pattern: '/collect', to: ['/admin/collect', '/car'] },
  { pattern: '/lookups', to: ['/car/list', '/car'] },
  { pattern: '/activity', to: ['/admin/activity', '/admin'] },
  { pattern: '/history', to: ['/admin/activity', '/admin'] },
  { pattern: '/users', to: ['/admin/users', '/admin'] },
  { pattern: '/workers', to: ['/admin/workers', '/admin'] },
  { pattern: '/discovery', to: ['/admin/discovery', '/admin'] },
  { pattern: '/settings', to: ['/admin/settings', '/admin'] },
  { pattern: '/layout', to: ['/admin/layout', '/admin'] },
  { pattern: '/spend', to: ['/admin/spend', '/admin'] },
  { pattern: '/tools', to: ['/admin/tools', '/admin'] },
  { pattern: '/ai-assessments', to: ['/car/ai', '/admin'] },
  { pattern: '/overview', to: ['/admin'] },
  // vin-central's admin sections (AdminPage.tsx Section)
  { pattern: '/admin/overview', to: ['/admin'] },
  { pattern: '/admin/history', to: ['/admin/activity', '/admin'] },
  { pattern: '/admin/ai', to: ['/car/ai', '/admin'] },
  // the old training monitor (:8600 / and /outcomes)
  { pattern: '/monitor', to: ['/admin/ops'] },
  { pattern: '/training', to: ['/admin/ops'] },
  { pattern: '/outcomes', to: ['/admin/ops/outcomes'] },
  { pattern: '/ops', to: ['/admin/ops'] },
  // a VIN in a path, VIN Oracle style
  { pattern: '/vin/:vin', to: ['/car/vin/:vin', '/car'] },
  { pattern: '/oracle/:vin?', to: ['/car/vin/:vin', '/car'] },
];

/** Query keys an old link may carry that the new page understands. */
export const KEEP_QUERY = ['lang', 'theme', 'explain', 'repair', 'margin', 'capital', 'buffer', 'tag'];
