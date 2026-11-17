import { useState } from 'react';
import InfoTip from '../../../kit/explain/InfoTip';
import { useTx } from '../../../kit/i18n';
import Field from '../../../kit/ui/Field';
import { WarnBox } from '../../../kit/ui/WarnBox';
import type { BuyView } from '../buyView';
import { bi } from '../words';

/** The override fields (Demand Lab /api/vinprice params). The bid settings are NOT here. */
export const CORRECT_FIELDS: { k: string; label: string; hint: string; numeric?: boolean; ph?: string }[] = [
  { k: 'make', label: 'Make', hint: 'As the auction writes it, e.g. TOYOTA.', ph: 'TOYOTA' },
  { k: 'model', label: 'Model', hint: 'e.g. Camry.', ph: 'Camry' },
  { k: 'year', label: 'Model year', hint: 'Four digits.', numeric: true },
  { k: 'mileage_km', label: 'Mileage, in km', hint: 'Kilometres, not miles.', numeric: true },
  { k: 'damage', label: 'Damage', hint: 'The auction’s wording, e.g. FRONT END.', ph: 'FRONT END' },
  { k: 'title', label: 'Title document', hint: 'The auction’s wording, e.g. SALVAGE CERTIFICATE.', ph: 'SALVAGE CERTIFICATE' },
  { k: 'est_retail_usd', label: 'Copart’s retail estimate, $', hint: 'Only if the listing shows one.', numeric: true },
];
export const CORRECT_KEYS = CORRECT_FIELDS.map((f) => f.k);

/**
 * "Correct something": every field wins over what the auction feed said; an empty field keeps
 * the recorded value. Make, model and year also price a VIN our car database does not know.
 */
export function CorrectForm({ initial, onCorrect, focusFirst }: {
  initial: Record<string, string>;
  onCorrect: (o: Record<string, string>) => void;
  focusFirst?: boolean;
}) {
  const x = useTx();
  const [form, setForm] = useState<Record<string, string>>(initial);
  return (
    <form className="car-correct" onSubmit={(e) => {
      e.preventDefault();
      const out: Record<string, string> = {};
      for (const f of CORRECT_FIELDS) {
        const s = (form[f.k] ?? '').trim();
        if (s !== '') out[f.k] = f.numeric ? s.replace(/[,\s$]/g, '') : s;
      }
      onCorrect(out);
    }}>
      <p className="car-muted">{x.t('Anything entered here wins over what the auction feed says. Leave a box empty to keep the recorded value.')}</p>
      <div className="car-correct-grid">
        {CORRECT_FIELDS.map((f, i) => (
          <Field key={f.k} label={x.t(f.label)} hint={x.t(f.hint)}>
            <input value={form[f.k] ?? ''} placeholder={f.ph} inputMode={f.numeric ? 'numeric' : undefined}
                   autoFocus={focusFirst && i === 0} spellCheck={false} autoComplete="off"
                   onChange={(e) => setForm({ ...form, [f.k]: e.target.value })} />
          </Field>
        ))}
      </div>
      <button type="submit" className="dl-btn">{x.t('Price it with these')}</button>
    </form>
  );
}

/** "Is this the right car?" (spec 4.8): provenance first, corrections behind a button. */
export default function FactsSheet({ v, onCorrect, overrides }: {
  v: BuyView;
  onCorrect?: (o: Record<string, string>) => void;
  overrides?: Record<string, string>;
}) {
  const x = useTx();
  const [correcting, setCorrecting] = useState(false);
  const c = v.car.counts;
  return (
    <div className="car-facts">
      <p>
        {x.tp('{a} facts from the auction listing, {b} filled in by us, {c} you entered.',
              { a: c.listing, b: c.ours, c: c.you })}
      </p>
      {v.car.resolvedBy === 'saved_copy' && (
        <WarnBox>{x.t('Our car database could not be reached live, so the car was read from a saved copy, which may be out of date.')}</WarnBox>
      )}
      <dl className="car-facts-list">
        {v.car.facts.map((f) => (
          <div key={f.key} className="car-fact">
            <dt>{x.t(f.label)}</dt>
            <dd>
              <span lang={f.latin ? 'en' : undefined}>{bi(f.value, x)}</span>
              <span className="car-fact-src">
                {f.original && f.original !== f.value.en
                  ? x.tp('{source}: “{original}”', { source: bi(f.source, x), original: f.original })
                  : bi(f.source, x)}
                {f.inferred && f.via && <InfoTip label={x.t('How we filled it in')} text={f.via} />}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      {onCorrect && !correcting && (
        <button type="button" className="dl-btn dl-btn--ghost" onClick={() => setCorrecting(true)}>
          {x.t('Correct something')}
        </button>
      )}
      {onCorrect && correcting && <CorrectForm initial={overrides ?? {}} onCorrect={onCorrect} focusFirst />}
    </div>
  );
}
