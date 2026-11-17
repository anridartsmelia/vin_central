import VcScope from '../../legacy/vc/VcScope';
import { LayoutProvider } from '../../legacy/vc/ui/layout';
import { AdminPage } from './AdminPage';

/** #/admin and #/admin/<section>: vin-central's admin area inside the unified app. */
export default function Page() {
  return (
    <VcScope>
      <LayoutProvider>
        <AdminPage />
      </LayoutProvider>
    </VcScope>
  );
}
