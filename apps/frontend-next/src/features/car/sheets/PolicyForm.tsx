import { useTx } from '../../../kit/i18n';
import Field from '../../../kit/ui/Field';
import NumberInput from '../../../kit/ui/NumberInput';

/** The bid's settings. Fractions for the shares, dollars for the contingency. */
export interface Policy { margin: number; capital: number; buffer: number; contingency: number }

/** The price formula's defaults (the API's own when a setting is left out). */
export const DEFAULT_POLICY: Policy = { margin: 0.12, capital: 0.18, buffer: 1, contingency: 500 };

const toPct = (f: number) => Math.round(f * 1000) / 10;

/**
 * "Your settings" in the bid sheet (spec 4.5): editable here, and a change re-prices the
 * page (the settings live in the route: margin, capital, buffer, contingency). The bid
 * settings are never in "Is this the right car?".
 */
export default function PolicyForm({ policy, onPolicy }: {
  policy: Policy;
  onPolicy: (p: Partial<Policy>) => void;
}) {
  const x = useTx();
  const isDefault = (Object.keys(DEFAULT_POLICY) as (keyof Policy)[]).every((k) => policy[k] === DEFAULT_POLICY[k]);
  return (
    <div className="car-policy">
      <Field label={x.t('Profit you want, % of the resale')}
             hint={x.t('Comes off the resale. The price formula gives no value; 12% is our assumption.')}
             termId="margin">
        <NumberInput value={toPct(policy.margin)} unit="%" min={0} max={80}
                     onChange={(n) => n != null && onPolicy({ margin: n / 100 })} />
      </Field>
      <Field label={x.t('Repair contingency, $')}
             hint={x.t('Held back on top of your repair estimate. $500 is the price formula’s default.')}
             termId="repair_contingency">
        <NumberInput value={policy.contingency} unit="$" min={0} max={20000}
                     onChange={(n) => n != null && onPolicy({ contingency: n })} />
      </Field>
      <Field label={x.t('Safety cushion, % of the gap to the low end')}
             hint={x.t('How much of the gap between the likely resale and its low end to hold back. 100% is the default.')}
             termId="safety_cushion">
        <NumberInput value={toPct(policy.buffer)} unit="%" min={0} max={300}
                     onChange={(n) => n != null && onPolicy({ buffer: n / 100 })} />
      </Field>
      <Field label={x.t('Cost of money, % a year')}
             hint={x.t('Sets the holding cost shown beside the bid. It is not taken off the bid.')}
             termId="carrying_cost">
        <NumberInput value={toPct(policy.capital)} unit="%/yr" min={0} max={100}
                     onChange={(n) => n != null && onPolicy({ capital: n / 100 })} />
      </Field>
      {!isDefault && (
        <button type="button" className="dl-btn dl-btn--ghost dl-btn--small" onClick={() => onPolicy({ ...DEFAULT_POLICY })}>
          {x.t('Back to the default settings')}
        </button>
      )}
    </div>
  );
}
