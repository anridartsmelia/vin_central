import VcScope from '../../legacy/vc/VcScope';
import { DealersPage } from './DealersPage';

/** #/dealers/**: vin-central's dealer intelligence inside the unified app. */
export default function Page() {
  return (
    <VcScope>
      <DealersPage />
    </VcScope>
  );
}
