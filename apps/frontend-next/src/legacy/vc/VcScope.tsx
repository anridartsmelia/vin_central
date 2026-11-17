import type { ReactNode } from 'react';
import LegacyScope from '../LegacyScope';
import { ToastProvider } from './ui/Toast';
import './vc.css';

/**
 * The one wrapper a ported vin-central screen needs:
 *
 *   export default function VehiclesPage() {
 *     return <VcScope><VehiclesList /></VcScope>;
 *   }
 *
 *  - `.vc-legacy` scope (LegacyScope): vin-central's stylesheet (./vc.css, generated from
 *    ./vc.source.css by scripts/scope-legacy-css.mjs) applies only inside it, and the token
 *    aliases (../vc-alias.css) give it the app's Deep Field palette, light and dark;
 *  - vin-central's ToastProvider (useToast() throws without one);
 *  - auth and language need no provider: legacy/vc/auth/AuthContext and legacy/vc/ui/lang read
 *    the app's own (src/auth, kit/i18n).
 *
 * The stylesheet is imported here, so it lands in the lazy chunk of the first ported page that
 * renders, not in the entry chunk.
 */
export default function VcScope({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <LegacyScope className={'vc-page' + (className ? ' ' + className : '')}>
      <ToastProvider>{children}</ToastProvider>
    </LegacyScope>
  );
}
