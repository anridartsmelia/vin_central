import { useState } from 'react';
import { api, type VinPrice } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import Card, { Failed, Loading } from '../../ui/Card';
import MethodNote from '../../ui/MethodNote';
import Section from '../../ui/Section';
import { useLang, useT, useTp } from '../../lib/i18n';
import ApproachTable from './ApproachTable';
import DealPanel from './DealPanel';
import ResalePath from './ResalePath';
import TargetCard from './TargetCard';
import { pct, usd } from './names';

/** Override fields, in the order the form shows them; values are what the API takes. */
const FIELDS: { k: string; label: string; type: 'text' | 'number'; ph?: string }[] = [
  { k: 'mileage_km', label: 'mileage (km)', type: 'number' },
  { k: 'year', label: 'model year', type: 'number' },
  { k: 'damage', label: 'damage', type: 'text', ph: 'FRONT END' },
  { k: 'title', label: 'title', type: 'text', ph: 'SALVAGE CERTIFICATE' },
  { k: 'est_retail_usd', label: 'Copart retail estimate $', type: 'number' },
  { k: 'repair', label: 'repair cost $', type: 'number' },
  { k: 'make', label: 'make', type: 'text', ph: 'TOYOTA' },
  { k: 'model', label: 'model', type: 'text', ph: 'Camry' },
];
/** Bid policy, entered in percent where the API takes a fraction. */
const POLICY: { k: string; label: string; api: string; def: number; scale: number }[] = [
  { k: 'margin', label: 'profit you want, % of resale', api: 'margin_pct', def: 12, scale: 100 },
  { k: 'capital', label: 'cost of money, % a year (holding cost, not in the bid)', api: 'capital_rate', def: 18, scale: 100 },
  { k: 'risk', label: 'risk buffer, % of the gap to the lower quartile', api: 'risk_factor', def: 100, scale: 100 },
  { k: 'contingency', label: 'repair contingency $', api: 'repair_contingency', def: 500, scale: 1 },
];
const PROV: [string, string][] = [
  ['make', 'make'], ['model', 'model'], ['year', 'model year'], ['mileage_km', 'mileage (km)'],
  ['damage_primary', 'damage'], ['title', 'title'], ['est_retail_usd', 'Copart retail estimate'],
  ['current_bid', 'last bid seen'], ['sale_location', 'auction yard'],
  ['fuel', 'fuel'], ['drive', 'drive'], ['body', 'body type'], ['transmission', 'gearbox'],
  ['displacement', 'engine (litres)'], ['cylinders', 'cylinders'],
];
const TARGETS = ['resale', 'new', 'auction'] as const;

/**
 * Price by VIN: one car, three prices, every model, and the deal.
 *
 * Everything on this tab comes from one request, so the three cards, the
 * table, the path and the bid always describe the same car with the same
 * overrides. The request only fires on "Price it" or a sample chip, never per
 * keystroke: a VIN half typed is not a car, and every request fits nothing
 * new but still prices three targets.
 */
export default function VinPriceTab() {
  const t = useT();
  const tp = useTp();
  const meta = useAsync(() => api.vinpriceMeta(), []);
  const [vin, setVin] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});
  const [query, setQuery] = useState<Record<string, string> | null>(null);
  // Bumped on every "Price it", so asking again with the same inputs asks
  // again: after a timeout, a 500 or a 'warming' answer the inputs are
  // unchanged and the deps alone would never fire.
  const [asked, setAsked] = useState(0);
  // The language is a dependency too: the bid's assumptions and the deal's
  // sentence are composed by the server, so a switch of language asks again
  // rather than leaving them in the language the car was first priced in.
  const { lang } = useLang();
  const res = useAsync(() => api.vinprice({ ...query!, lang }),
                       [JSON.stringify(query), asked, lang], !!query);

  const submit = (v = vin) => {
    const q: Record<string, string> = { vin: v.trim().toUpperCase() };
    if (!q.vin) return;
    for (const f of FIELDS) if ((form[f.k] ?? '').trim() !== '') q[f.k] = form[f.k].trim();
    for (const p of POLICY) {
      const s = (form[p.k] ?? '').trim();
      if (s !== '' && Number.isFinite(Number(s))) q[p.api] = String(Number(s) / p.scale);
    }
    setQuery(q);
    setAsked((n) => n + 1);
  };
  const r = res.data;

  return (
    <>
      <Section n={1} title="Price by VIN"
               lede="Paste a VIN. Three prices come back: what the car sells for here, what the same model costs new, and what the auction should take. Each comes from every model that can run, beside how well that model did when it was tested on cars that had already sold.">
        <Card title="The car">
          <form className="vp-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <input className="vp-vin" value={vin} maxLength={20} spellCheck={false}
                   aria-label={t('VIN')} placeholder={t('17-character VIN')}
                   onChange={(e) => setVin(e.target.value)} />
            <button type="submit" className="vp-go" disabled={!vin.trim() || res.loading}>
              {t('Price it')}
            </button>
          </form>
          {meta.data && meta.data.sample_vins.length > 0 && (
            <div className="vp-chips">
              <span className="vp-chips-k">{t('try one:')}</span>
              {meta.data.sample_vins.map((s) => (
                <button key={s.vin} type="button" className="vp-chip" title={s.vin}
                        onClick={() => { setVin(s.vin); submit(s.vin); }}>
                  {s.label}{s.source === 'iaai' ? ' · IAAI' : ''}
                </button>
              ))}
            </div>
          )}
          {meta.data && (
            <p className="note" style={{ marginTop: 10 }}>
              {meta.data.oracle.reachable
                ? t('VIN Oracle is up: each VIN is read live from vin-central.')
                : t('VIN Oracle is not answering: VINs are read from the frozen copy of vin-central.')}
            </p>
          )}
          <MethodNote title="Correct what the auction feed says">
            <p>{t('Anything entered here wins over what vin-central recorded. Leave a box empty to keep the recorded value. Make, model and year also let you price a VIN vin-central does not know.')}</p>
            <div className="vp-over">
              {FIELDS.map((f) => (
                <label key={f.k}><span>{t(f.label)}</span>
                  <input type={f.type} value={form[f.k] ?? ''} placeholder={f.ph}
                         onChange={(e) => setForm({ ...form, [f.k]: e.target.value })} />
                </label>
              ))}
              {POLICY.map((p) => (
                <label key={p.k}><span>{t(p.label)}</span>
                  <input type="number" value={form[p.k] ?? ''} placeholder={String(p.def)}
                         onChange={(e) => setForm({ ...form, [p.k]: e.target.value })} />
                </label>
              ))}
            </div>
          </MethodNote>
        </Card>
      </Section>

      {res.error && <Failed error={res.error} />}
      {res.loading && <Loading what="three prices" />}
      {r && !r.ok && <NotPriced r={r} />}
      {r && r.ok && r.warming && (
        <div className="flags" style={{ marginTop: 14 }}>
          <div className="flag flag-warn">
            {t('Some of the price models are still being fitted after a restart or a code change. Their cards say so; press “Price it” again in a few minutes.')}
          </div>
        </div>
      )}
      {r && r.ok && r.targets && (
        <>
          <EngineStatus r={r} />
          <CarFacts r={r} />

          <Section n={2} title="Three prices"
                   lede="Each card shows the model that did best in testing and could price this car, its most likely number, and the ranges it gives.">
            <div className="triple" style={{ marginTop: 0 }}>
              {TARGETS.map((k) => r.targets![k] && <TargetCard key={k} x={r.targets![k]!} />)}
            </div>
          </Section>

          <Section n={3} title="Every model, side by side"
                   lede="Ordered by how they did in testing, best first. The highlighted row is the one the card above uses. The AI models run on the GPU server and show their test score only.">
            {TARGETS.map((k) => r.targets![k]?.ok && (
              <Card key={k} title={k === 'resale' ? 'Resale: every model' : k === 'new' ? 'New price: every model' : 'Auction: every model'}
                    style={{ marginTop: 12 }}>
                <ApproachTable x={r.targets![k]!} />
              </Card>
            ))}
          </Section>

          {r.targets.resale?.path?.champion && (
            <Section n={4} title="Resale over the next six months"
                     lede={r.targets.resale?.sale
                       ? 'The same car priced month by month from today. The grey dashed line marks the day it arrives in Rustavi; the coloured one marks the expected sale, which is the price the bid below uses.'
                       : 'The same car priced month by month from today. The dashed line marks the day it arrives in Rustavi, which is the price the bid below uses.'}>
              <Card><ResalePath x={r.targets.resale} /></Card>
            </Section>
          )}

          <Section n={5} title="What to bid, and whether it pays">
            <DealPanel r={r} />
          </Section>

          <Section n={6} title="What this rests on">
            <Caveats r={r} />
          </Section>
          <p className="note" style={{ marginTop: 14 }}>
            {tp('Priced as of {d}. Company sales {a}; vin-central frozen {b}.',
                { d: r.as_of ?? '', a: r.inputs?.derived ?? '', b: r.inputs?.central ?? '' })}
          </p>
        </>
      )}
    </>
  );
}

/**
 * The price engine's statuses for this car (Logic 8). A car the engine refuses
 * is still priced by our own champion, so the refusal is said first and plainly:
 * the number below is ours, and the engine's own rules would give none.
 */
function EngineStatus({ r }: { r: VinPrice }) {
  const t = useT();
  const tp = useTp();
  const cov = r.price_engine_coverage;
  const adv = (r.statuses ?? []).filter((s) => !s.blocking);
  if (!cov && adv.length === 0) return null;
  return (
    <div className="flags" style={{ marginTop: 14 }}>
      {cov && cov.covered === false && (
        <div className="flag flag-block">
          <strong>{t('Outside the price engine’s coverage')}</strong>{' '}({cov.code}){'. '}
          {cov.reason}{' '}
          {t('The prices below come from our own models, which price it anyway; the price engine would give no number.')}
        </div>
      )}
      {adv.map((s) => (
        <div className="flag flag-warn" key={s.code}>
          {tp('Price engine status {code}: {text}', { code: s.code, text: t(s.text) })}
        </div>
      ))}
    </div>
  );
}

function NotPriced({ r }: { r: VinPrice }) {
  const t = useT();
  const tp = useTp();
  const res = r.resolution;
  return (
    <div className="flags" style={{ marginTop: 14 }}>
      <div className="flag flag-block">
        {res && !res.found
          ? tp('{vin} is not in vin-central. Enter make, model and year under “Correct what the auction feed says” to price it anyway.',
               { vin: res.vin ?? '' })
          : res && !res.is_car
          ? tp('{vin} is not a passenger car this system prices.', { vin: res.vin ?? '' })
          : res?.refused
          ? t('The model of this car is not known, so it is not priced: a price is always the price of a model. Enter the model under “Correct what the auction feed says” to price it.')
          : t('This car could not be priced.')}
      </div>
      {/* The API's notes are English prose; the one that adds something to
          the flag above is the fallback to the frozen copy, said here. */}
      {res?.notes.some((n) => n.includes('could not be reached')) && (
        <div className="flag flag-warn">
          {t('VIN Oracle could not be reached, so the car was read from the frozen copy of vin-central, which may be out of date.')}
        </div>
      )}
    </div>
  );
}

/** What the car is, and who said so: the answer is only as right as this table. */
function CarFacts({ r }: { r: VinPrice }) {
  const t = useT();
  const tp = useTp();
  const res = r.resolution;
  const prov = r.provenance ?? {};
  const fmt = (k: string, v: string | number) =>
    k === 'est_retail_usd' || k === 'current_bid' ? usd(Number(v))
      : k === 'mileage_km' ? Number(v).toLocaleString('en') : String(v);
  return (
    <Card title="Where each fact came from" style={{ marginTop: 18 }}
          note={res?.resolved_by === 'vin-oracle'
            ? 'Read live from vin-central through VIN Oracle.'
            : res?.resolved_by === 'vin-central snapshot'
            ? 'VIN Oracle could not be reached, so this was read from the frozen copy of vin-central, which may be out of date.'
            : 'Not in vin-central: priced from what you entered.'}>
      <div className="vp-prov">
        {PROV.filter(([k]) => prov[k]).map(([k, label]) => (
          <div className="stat" key={k}>
            <span className="k">{t(label)}</span>
            <span className="v vp-provv">
              {fmt(k, prov[k].value)}
              <span className="vp-src">
                {prov[k].source === 'override' ? t('you entered it') : prov[k].source}
              </span>
            </span>
          </div>
        ))}
      </div>
      {res && res.overrides.length > 0 && (
        <p className="note" style={{ marginTop: 8 }}>
          {tp('You changed: {list}.', { list: res.overrides.join(', ') })}
        </p>
      )}
    </Card>
  );
}

/** The bid-policy caveat's numbers, formatted the way the deal panel shows them. */
function policyVars(p: NonNullable<NonNullable<VinPrice['max_bid']>['policy']>) {
  return { m: pct(p.margin_pct), c: usd(p.repair_contingency ?? 0), k: pct(p.risk_factor),
           r: pct(p.capital_rate) };
}

function Caveats({ r }: { r: VinPrice }) {
  const t = useT();
  const tp = useTp();
  return (
    <Card>
      <ul className="caveats vp-caveats">
        {(r.caveats ?? []).map((c) => (
          <li key={c.code}>
            {c.code === 'auction_proxy'
              ? tp('The auction price is a proxy: the last bid Copart showed once the sale time had passed, not a confirmed hammer price. It is learned from {rows} cars and tested on {scored} from a single block of time, so no auction model is proven better than another.',
                   { rows: String(c.rows ?? '—'), scored: String(c.scored ?? '—') })
              : c.code === 'auction_no_test' && c.scored != null
              ? tp('No auction model has a valid test yet. The models learn from {rows} cars whose bid was read after their sale, all from one sale slot, so nothing later is left to test them on. The ranking shown is provisional: it scores {scored} bids read 45 minutes into a sale that was still running, some of them not final prices.',
                   { rows: String(c.rows ?? '—'), scored: String(c.scored) })
              : c.code === 'new_thin'
              ? tp('The new price is thin: three weeks of myauto.ge asking prices, and only {n} of the tested listings were at 0 km. It is a model of the whole market asked about 0 km.',
                   { n: String(c.new_scored ?? '—') })
              : c.code === 'new_dealer_vat'
              ? t('The new price is given twice: from a private seller, who charges no VAT, and as a dealer would list it. The listings do not state whether a dealer’s price includes 18% VAT, so the dealer figure’s VAT basis is unknown. No dealer listing is a new car, so the dealer figure carries over what dealers ask for used cars.')
              : c.code === 'ai_on_gpu'
              ? t('The AI models (neural networks and pretrained models) run on the GPU server. This page shows how they scored in testing, never a live number for this car.')
              : c.code === 'snapshot_resolution'
              ? t('VIN Oracle could not be reached, so the car was read from the frozen copy of vin-central, which may be out of date.')
              : c.code === 'odometer_placeholder'
              ? tp('The odometer reads {km} km on a {year} car, which is a blank, not a reading; the car is priced with its mileage unknown.',
                   { km: Number(c.value_km ?? 0).toLocaleString('en'), year: String(r.car?.year ?? '') })
              : c.code === 'fuel_inferred'
              ? tp('No source gives this car’s fuel; it is taken as {fuel}.', { fuel: t(String(c.value ?? '')) })
              : c.code === 'new_extrapolated'
              ? t('The new price is an extrapolation, not a market price: myauto.ge has no new listing of this model, or none of a recent model year.')
              : c.code === 'outside_engine_coverage'
              ? tp('Outside the price engine’s coverage ({code}): the price engine would give no number for this car; ours prices it anyway.', { code: String(c.status ?? '') })
              : c.code === 'resale_at_sale' && c.anchor === 'as_of'
              ? tp('The max bid and the deal price the resale at the expected sale date, {date}: {auction}, taken as the auction date because this car has no auction still ahead of its sale, plus the median {days} days from auction to sale of the company’s cars sold in the last 12 months (the price engine prices at 6 months). The price at arrival is shown for information only.',
                   { date: String(c.date ?? ''), auction: String(c.auction_date ?? ''),
                     days: String(Math.round(Number(c.days ?? 0))) })
              : c.code === 'resale_at_sale'
              ? tp('The max bid and the deal price the resale at the expected sale date, {date}: the auction date plus the median {days} days from auction to sale of the company’s cars sold in the last 12 months (the price engine prices at 6 months). The price at arrival is shown for information only.',
                   { date: String(c.date ?? ''), days: String(Math.round(Number(c.days ?? 0))) })
              : c.code === 'bid_policy' && r.max_bid?.policy
              ? (r.max_bid.policy.carry_in_bid
                ? tp('Margin {m} of resale is an assumption: the price engine’s spec gives no value (realised gross margin is a median 30.3% before repair). Repair carries a {c} contingency and the risk buffer is {k} of the gap to the lower quartile, both the price engine’s defaults. The holding cost ({r} a year, an assumption with no cited source) is subtracted from the bid.',
                     policyVars(r.max_bid.policy))
                : tp('Margin {m} of resale is an assumption: the price engine’s spec gives no value (realised gross margin is a median 30.3% before repair). Repair carries a {c} contingency and the risk buffer is {k} of the gap to the lower quartile, both the price engine’s defaults. The holding cost ({r} a year, an assumption with no cited source) is shown but not subtracted from the bid, as in the price engine’s formula.',
                     policyVars(r.max_bid.policy)))
              : c.code === 'code_stale'
              ? t('The server runs price code older than the files on disk; it needs a restart to load the current code.')
              : c.text}
          </li>
        ))}
        <li>{t('Repair cost is never guessed. Without one, the bid is withheld and the deal shows the most a repair can cost.')}</li>
      </ul>
    </Card>
  );
}
