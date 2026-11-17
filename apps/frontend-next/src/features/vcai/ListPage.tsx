import { navigate } from '../../kit/route';
import VcScope from '../../legacy/vc/VcScope';
import { LayoutProvider } from '../../legacy/vc/ui/layout';
import { AiAssessmentsPanel } from './AiAssessmentsPanel';
import { CarsHeader } from '../../legacy/vc/ui/CarsHeader';
import { useLang } from '../../legacy/vc/ui/lang';

function Head() {
  const { ka } = useLang();
  return (
    <CarsHeader
      tab="ai"
      title={ka ? 'AI გადაწყვეტილებები' : 'AI decisions'}
      sub={ka
        ? 'ყველა AI გარანტიის შეფასება: რა გადაწყვიტა, რა დაჯდა და რა თქვეს ექსპერტებმა.' /* [native] */
        : 'Every AI guarantee assessment: what it decided, what it cost and what experts said about it.'}
      source={ka ? 'AI შეფასება' : 'AI assessment'}
    />
  );
}

/**
 * #/car/ai: every AI assessment, what it decided and what it cost
 * (vin-central's Admin -> AI section). Admin and up; a row opens the car's decision page.
 */
export default function AiListPage() {
  return (
    <VcScope>
      <LayoutProvider>
        <main className="container">
          <Head />
          <AiAssessmentsPanel onSelectVin={(vin) => navigate(`#/car/vin/${encodeURIComponent(vin)}/ai`)} />
        </main>
      </LayoutProvider>
    </VcScope>
  );
}
