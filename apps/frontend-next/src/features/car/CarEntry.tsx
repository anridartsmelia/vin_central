import { useEffect, useState } from 'react';
import { PageHeader } from '../../kit/ui';
import { api } from '../../api/client';
import type { VinPriceMeta } from '../../api/client';
import StartHere from '../../kit/explain/StartHere';
import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import { useApi } from '../../kit/useApi';
import Field from '../../kit/ui/Field';
import NumberInput from '../../kit/ui/NumberInput';
import { makeName } from './buyView';
import { REPAIR_INPUT, REPAIR_UNKNOWN, cleanVin } from './carRoute';
import { TOUR_PARAM, TOUR_REPAIR } from './tour';

/** "2014 TOYOTA CAMRY" -> "2014 Toyota Camry". */
export function sampleLabel(s: string): string {
  return s.split(' ').map((w) => (/^\d+$/.test(w) ? w : makeName(w))).join(' ');
}

const MODEL_DEFAULTS = { year: 2015, km: 180000 };

/**
 * Car, first visit (spec 4.1): VIN and repair together, "I don't know yet", sample chips,
 * the "No VIN? Estimate by model" link and the Start here card. Nothing is fetched per
 * keystroke: "Price it" goes to `#/car/vin/<VIN>?repair=...`, which prices the car.
 */
export default function CarEntry() {
  const x = useTx();
  const route = useRoute();
  const meta = useApi(() => api.vinpriceMeta(), []);
  const [vin, setVin] = useState('');
  const [repair, setRepair] = useState<number | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [allChips, setAllChips] = useState(false);
  const samples = meta.data?.sample_vins ?? [];

  const go = (v: string, rep: number | 'unknown' | null, extra: Record<string, string | number> = {}) => {
    route.go(['car', 'vin', cleanVin(v)], { repair: rep ?? undefined, ...extra });
  };
  const repairParam = (): number | 'unknown' | null => (repair != null ? repair : unknown ? REPAIR_UNKNOWN : null);

  // `#/car?tour=car`: the tour runs on an answer, so open the first sample with a repair.
  const wantsTour = route.query.get(TOUR_PARAM);
  useEffect(() => {
    if (wantsTour && samples.length) {
      route.go(['car', 'vin', samples[0].vin], { repair: TOUR_REPAIR, [TOUR_PARAM]: wantsTour }, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsTour, samples.length]);

  const submit = () => {
    const v = cleanVin(vin);
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(v)) {
      setErr(!v ? x.t('Paste the VIN first.')
        : v.length === 17 ? x.t('This is not a VIN: a VIN never has the letters I, O or Q.')
        : x.tp('A VIN has 17 characters; this one has {n}.', { n: v.length }));
      return;
    }
    setErr(null);
    go(v, repairParam());
  };

  const modelLink = (m: VinPriceMeta | null) => {
    const unit = m?.sample_vins[0]?.unit;
    return unit ? () => route.go(['car', 'model', unit], MODEL_DEFAULTS) : null;
  };
  const toModel = modelLink(meta.data);
  const shown = allChips ? samples : samples.slice(0, 2);

  return (
    <div className="dl-page car-entry">
      <PageHeader title={x.t('Should I bid on this car?')}
                  sub={x.t('Paste a VIN: the answer comes first, and the full report on the car builds itself below it.')}
                  tabs={[
                    { id: 'car', label: x.t('Car'), href: '#/car', active: true },
                    { id: 'reports', label: x.t('My reports'), href: '#/car/reports' },
                  ]} />
      <form className="car-form" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="car-form-row">
          <div data-tour="car.vin">
            <Field label={x.t('VIN from the auction listing')} hint={x.t('17 characters, letters and digits.')}
                   tip={x.t('The VIN is on the Copart or IAAI listing. We look the car up in our car database.')}
                   termId="car_database" error={err}>
              <input value={vin} maxLength={20} spellCheck={false} autoComplete="off" autoCapitalize="characters"
                     onChange={(e) => setVin(e.target.value)} />
            </Field>
          </div>
          {REPAIR_INPUT && <div data-tour="car.repair">
            <Field label={x.t('Repair estimate, $')} hint={x.t('We never guess repairs. No bid without one.')}
                   tip={x.t('We never guess repairs: the bid comes off it dollar for dollar.')}>
              <NumberInput value={repair} unit="$" min={0} max={100000}
                           onChange={(n) => { setRepair(n); if (n != null) setUnknown(false); }} />
            </Field>
          </div>}
        </div>
        {REPAIR_INPUT && <Field label={x.t('I don’t know the repair cost yet')}
               hint={x.t('Tick it to see the price before repairs instead of a bid.')}>
          <input type="checkbox" className="car-checkbox" checked={unknown && repair == null}
                 disabled={repair != null} onChange={(e) => setUnknown(e.target.checked)} />
        </Field>}
        <button type="submit" className="dl-btn car-go">{x.t('Price it')}</button>
      </form>

      {samples.length > 0 && (
        <div className="car-chips">
          <span className="car-chips-k">{x.t('Try an example:')}</span>
          {shown.map((s) => (
            <button key={s.vin} type="button" className="dl-chip" onClick={() => go(s.vin, repairParam() ?? REPAIR_UNKNOWN)}>
              {sampleLabel(s.label)}{s.source === 'iaai' ? ' · IAAI' : ''}
            </button>
          ))}
          {!allChips && samples.length > 2 && (
            <button type="button" className="dl-chip" onClick={() => setAllChips(true)}>
              {x.tp('+{n} more', { n: samples.length - 2 })}
            </button>
          )}
        </div>
      )}
      {toModel && (
        <p className="car-model-link">
          <button type="button" className="dl-link" onClick={toModel}>{x.t('No VIN? Estimate by model')} ›</button>
        </p>
      )}

      <StartHere steps={REPAIR_INPUT ? [x.t('Paste the VIN'), x.t('Enter your repair estimate'), x.t('Tap any number to see why')]
                   : [x.t('Paste the VIN'), x.t('Tap any number to see why')]}
                 onExample={samples.length ? () => go(samples[0].vin, REPAIR_UNKNOWN) : undefined}
                 onTour={samples.length ? () => go(samples[0].vin, TOUR_REPAIR, { [TOUR_PARAM]: 'car' }) : undefined} />
    </div>
  );
}
