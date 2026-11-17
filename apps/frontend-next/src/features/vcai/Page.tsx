import { useRoute } from '../../kit/route';
import VcScope from '../../legacy/vc/VcScope';
import { LayoutProvider } from '../../legacy/vc/ui/layout';
import { useLang } from '../../legacy/vc/ui/lang';
import { AiPanel } from './AiPanel';
import { CarsHeader } from '../../legacy/vc/ui/CarsHeader';

/**
 * #/car/vin/<VIN>/ai: the AI guarantee decision of one car, i.e.
 * vin-central's AiPanel (readiness checklist, run, live progress, standing verdict, earlier
 * runs) with its full report in ReportModal. On an instance without an AI key the run button
 * is disabled and says so; reports already on file still open.
 */
function AiScreen() {
  const r = useRoute();
  const vin = decodeURIComponent(r.path[2] ?? '').toUpperCase();
  const { ka } = useLang();
  const car = `#/car/vin/${encodeURIComponent(vin)}`;
  return (
    <main className="container">
      <CarsHeader
        title={ka ? 'გარანტიის გადაწყვეტილება' : 'Guarantee decision'}
        sub={<>
          <span className="mono">{vin}</span>{' · '}
          {ka
            ? 'AI ამოწმებს, შეიძლება თუ არა ამ მანქანაზე გარანტიის მიცემა, და ხსნის რატომ.' /* [native] */
            : 'The AI checks whether this car can be guaranteed, and explains why.'}
        </>}
        source={ka ? 'AI შეფასება' : 'AI assessment'}
        actions={<>
          <a className="btn btn-primary" href={car}>{ka ? 'სრული ანგარიში' : 'Full report'}</a>
          <a className="btn ghost" href={`${car}/facts`}>{ka ? 'ფაქტები და წყაროები' : 'Facts and sources'}</a>
        </>}
      />
      <div>
        {vin ? <AiPanel vin={vin} /> : null}
      </div>
    </main>
  );
}

export default function AiPage() {
  return (
    <VcScope>
      <LayoutProvider>
        <AiScreen />
      </LayoutProvider>
    </VcScope>
  );
}
