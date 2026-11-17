import { useRoute } from '../../kit/route';
import VcScope from '../../legacy/vc/VcScope';
import { LayoutProvider } from '../../legacy/vc/ui/layout';
import { useLang } from '../../legacy/vc/ui/lang';
import { VehicleDrawer } from './VehicleDrawer';
import { CarsHeader } from '../../legacy/vc/ui/CarsHeader';

/**
 * #/car/vin/<VIN>/facts: "Facts and sources" for one car, i.e.
 * vin-central's VehicleDrawer (attributes with their sources, history, photos, auction links,
 * collect, the AI guarantee decision). Closing it goes back to the Car page of the same VIN.
 */
function FactsScreen() {
  const r = useRoute();
  const vin = decodeURIComponent(r.path[2] ?? '').toUpperCase();
  const { ka } = useLang();
  const back = `#/car/vin/${encodeURIComponent(vin)}`;
  return (
    <main className="container">
      <CarsHeader
        title={ka ? 'ფაქტები და წყაროები' : 'Facts and sources'}
        sub={<span className="mono">{vin}</span>}
        actions={<>
          <a className="btn btn-primary" href={back}>{ka ? 'სრული ანგარიში' : 'Full report'}</a>
          <a className="btn ghost" href={`${back}/ai`}>{ka ? 'გარანტიის გადაწყვეტილება' : 'Guarantee decision'}</a>
          <a className="btn ghost" href="#/car/list">{ka ? 'ყველა მანქანა' : 'All cars'}</a>
        </>}
      />
      {/* fefix1: the facts ARE this page, so they render inline, not as a modal drawer whose scrim covered the header
          and the buttons above (a click on the menu closed the drawer instead of opening the menu). */}
      {vin && <VehicleDrawer vin={vin} inline onClose={() => r.go(['car', 'vin', vin])} />}
    </main>
  );
}

export default function FactsPage() {
  return (
    <VcScope>
      <LayoutProvider>
        <FactsScreen />
      </LayoutProvider>
    </VcScope>
  );
}
