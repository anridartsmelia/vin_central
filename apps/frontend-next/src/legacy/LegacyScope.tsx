import type { ReactNode } from 'react';

/**
 * The wrapper a ported vin-central screen lives in (plan section 6 "Design system merge").
 *
 *   <LegacyScope><VehiclesList /></LegacyScope>
 *
 * Everything inside answers to `.vc-legacy`: its stylesheet was put under that scope by
 * scripts/scope-legacy-css.mjs, and legacy/vc-alias.css maps vin-central's 29 colour, shape and
 * shadow tokens onto the Lab's, so the screen takes the shared palette (dark mode included)
 * without a line of its CSS being edited. As the screen is converted to the kit its rules and
 * then this wrapper go away.
 *
 * A ported screen's stylesheet is imported by that screen's own folder, never from here:
 *   scripts/scope-legacy-css.mjs <old.css> --out src/features/<name>/legacy.css
 */
export default function LegacyScope({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={'vc-legacy' + (className ? ' ' + className : '')}>{children}</div>;
}
