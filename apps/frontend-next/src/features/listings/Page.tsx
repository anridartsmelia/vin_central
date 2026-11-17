import VcScope from '../../legacy/vc/VcScope';
import { MyautoPage } from './MyautoPage';

/** #/market/listings: vin-central's myauto.ge tab, unchanged inside VcScope. */
export default function ListingsPage() {
  return (
    <VcScope>
      <MyautoPage />
    </VcScope>
  );
}
