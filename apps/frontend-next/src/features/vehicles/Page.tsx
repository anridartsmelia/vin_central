import { useRoute } from '../../kit/route';
import VcScope from '../../legacy/vc/VcScope';
import { LayoutProvider } from '../../legacy/vc/ui/layout';
import { useLang } from '../../legacy/vc/ui/lang';
import { CarsHeader, todayIso } from '../../legacy/vc/ui/CarsHeader';
import { MyLookups } from '../lookups/MyLookups';
import { VehicleDrawer } from './VehicleDrawer';
import { VehiclesList } from './VehiclesList';

/**
 * #/car/list[/<VIN>]: vin-central's Vehicles tab. Recent lookups, the
 * collected-VIN list (source filters, live search) and, when the address carries a VIN, the
 * VehicleDrawer over it. The drawer state lives in the address so a drawer can be linked.
 */
function VehiclesScreen() {
  const r = useRoute();
  const vin = r.path[2] ? decodeURIComponent(r.path[2]).toUpperCase() : null;
  const { ka } = useLang();
  // D22: a car opens its full report (the car page); the facts drawer stays reachable at #/car/list/<VIN>.
  const open = (v: string) => r.go(['car', 'vin', v]);
  return (
    <main className="container">
      <CarsHeader
        tab="cars"
        title={ka ? 'ყველა მანქანა' : 'All cars'}
        sub={ka
          ? 'ყველა მანქანა, რომელზეც მონაცემები შევაგროვეთ. დააჭირეთ მანქანას მისი სრული ანგარიშის გასახსნელად.' // [native]
          : 'Every car we have collected data on. Tap a car to open its full report.'}
        dataDate={todayIso()}
        source={ka ? 'ჩვენი მონაცემთა ბაზა' : 'Our database'}
        actions={<a className="btn btn-primary" href="#/car">{ka ? 'ახალი VIN-ის შემოწმება' : 'Check a new VIN'}</a>}
      />
      <MyLookups onSelect={open} />
      <VehiclesList refreshKey={0} onSelect={open} />
      {vin && <VehicleDrawer vin={vin} onClose={() => r.go(['car', 'list'])} />}
    </main>
  );
}

export default function VehiclesPage() {
  return (
    <VcScope>
      <LayoutProvider>
        <VehiclesScreen />
      </LayoutProvider>
    </VcScope>
  );
}
