import { useEffect, useState } from 'react';
import { api, type Duration, type MaxBid, type PriceUnit } from '../../api/client';
import { evidence } from '../../lib/words';
import { useLang, useT, useTp } from '../../lib/i18n';
import { useCar } from '../../lib/car';
import CarPicker from '../../ui/CarPicker';
import SurvivalChart from '../../ui/SurvivalChart';
import ExplainPanel from '../explain/ExplainPanel';

/**
 * The decision the three targets exist to support.
 *
 * Repair has no default. It comes from the damage assessment in vin-central,
 * which does not talk to this system yet, and a max bid with a silently-zero
 * repair line is the kind of confident wrong answer that loses money. Leave it
 * blank and the screen refuses to show a bid, on purpose.
 */
export default function DecideCard() {
  const t = useT();
  const tp = useTp();
  const [units, setUnits] = useState<PriceUnit[]>([]);
  // Shared across tabs: picking a car on one screen must not leave the
  // next screen quietly answering about a different one.
  const { unit, setUnit, year, mileage } = useCar();
  const [repair, setRepair] = useState<string>('');
  const [bid, setBid] = useState<MaxBid | null>(null);
  const [dur, setDur] = useState<Duration | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.priceUnits()
      .then((u) => {
        setUnits(u);
        // Only seed a default when nothing is chosen yet. The selection is
        // shared across tabs now, so setting it unconditionally on mount would
        // throw away the car the reader picked on another screen the moment
        // they came here to see what to bid for it.
        setUnit((cur) => cur
          || u.find((x) => /Camry/.test(x.unit))?.unit || u[0]?.unit || '');
      })
      .catch((e) => setErr(String(e)));
  }, [setUnit]);

  // The language is a dependency, and is passed rather than read from storage:
  // the refusal reasons and the explanation are written by the server, and
  // this effect runs before the language provider has stored the new choice.
  const { lang } = useLang();
  useEffect(() => {
    if (!unit) return;
    let live = true;
    setErr(null);
    const q: Record<string, string> = { unit, year: String(year.value), mileage: String(mileage.value), lang };
    if (repair.trim() !== '') q.repair = repair;
    api.maxbid(q).then((b) => { if (live) setBid(b); })
      .catch((e) => { if (live) { setBid(null); setErr(String(e)); } });
    api.duration({ unit, lang }).then((d) => { if (live) setDur(d); })
      .catch(() => { if (live) setDur(null); });
    return () => { live = false; };
  }, [unit, year.value, mileage.value, repair, lang]);

  const c = bid?.usable ? bid.components : undefined;
  // Since the price formula landed (2026-10-19) the bid takes off a repair
  // contingency, and the holding cost sits beside it, not in it. The old rows
  // left the contingency out (the lines no longer added up to the bid) and
  // printed the holding cost as "-$0" whenever it was not in the bid.
  const cont = c?.repair_contingency ?? 0;
  const holdUnknown = !!bid?.holding && bid.holding.months == null;
  const carryInBid = !!bid?.holding?.in_bid;
  const holding = c?.holding_cost ?? bid?.holding?.cost ?? 0;
  const lines: { k: string; v: number | null; sign: number; say?: string }[] = c ? [
    { k: 'what it should sell for in 6 months', v: c.resale_central, sign: 1 },
    { k: 'cost of getting it here', v: -c.landed_cost, sign: -1 },
    { k: 'repairs', v: c.repair == null ? null : -c.repair, sign: -1 },
    ...(cont ? [{ k: 'repair contingency', v: -cont, sign: -1 }] : []),
    ...(carryInBid && holdUnknown
      ? [{ k: 'holding cost (in the bid)', v: null, sign: -1,
           say: 'not estimated - the bid is optimistic' }]
      : c.carrying_cost ? [{ k: 'holding cost (in the bid)', v: -c.carrying_cost, sign: -1 }] : []),
    { k: 'the profit you want', v: -c.margin, sign: -1 },
    { k: 'held back in case it sells low', v: -c.risk_buffer, sign: -1 },
  ] : [];

  return (
    <>
      <div className="card">
        <h2>{t('Maximum bid')}</h2>
        <p className="note">
          {t('The most you can pay at auction and still make your money. Start from '
             + 'what the car should sell for, take off what the price engine’s formula counts '
             + '(landed cost, repair and its contingency, margin and risk buffer), and what '
             + 'is left is the bid. The holding cost is shown separately and not taken off.')}
        </p>

        <div className="pform">
          <label><span>{t('car model')}</span>
            <CarPicker units={units} value={unit} onChange={setUnit} />
          </label>
          <label><span>{t('model year')}</span>
            <input type="number" value={year.text} min={1995} max={2027}
                   aria-invalid={year.invalid}
                   onChange={(e) => year.set(e.target.value)} />
          </label>
          <label><span>{t('mileage (km)')}</span>
            <input type="number" value={mileage.text} min={1000} max={500000} step={5000}
                   aria-invalid={mileage.invalid}
                   onChange={(e) => mileage.set(e.target.value)} />
          </label>
          <label><span>{t('repair cost $')}</span>
            <input type="number" value={repair} min={0} step={100} placeholder={t('required')}
                   onChange={(e) => setRepair(e.target.value)} />
          </label>
        </div>

        {err && <div className="err" style={{ padding: 18, fontSize: 12 }}>{err}</div>}

        {bid && (
          <>
            <div className="verdict" style={{ paddingBottom: 8 }}>
              {bid.usable ? (
                <>
                  <div className="big">${bid.max_bid!.toLocaleString()}</div>
                  <div className="lab">{t('bid no more than this')}</div>
                </>
              ) : (
                <>
                  <div className="big" style={{ color: 'var(--muted)', fontSize: 22 }}>
                    {t('no bid')}
                  </div>
                  {/* The engine says why, and the reasons are not the same
                      kind of thing: "no repair estimate" is a missing input,
                      "the costs exceed the forecast resale price" is an
                      answer. Printing one sentence for both told the buyer to
                      go fetch a number that would not have changed anything. */}
                  <div className="lab">
                    {(bid.blocking && bid.blocking.length)
                      ? bid.blocking.join(' ')
                      : bid.reason ?? t('no reason was given')}
                  </div>
                </>
              )}
            </div>

            <div className="waterfall">
              {lines.map((l) => (
                <div className="wf" key={l.k}>
                  <span className="wf-k">{t(l.k)}</span>
                  <span className="wf-v" style={{
                    color: l.v == null ? 'var(--s5)'
                      : l.sign > 0 ? 'var(--ink)' : 'var(--ink2)',
                  }}>
                    {l.v == null ? t(l.say ?? 'not supplied')
                      : `${l.v < 0 ? '−' : ''}$${Math.abs(l.v).toLocaleString()}`}
                  </span>
                </div>
              ))}
              {bid.usable && (
                <div className="wf wf-total">
                  <span className="wf-k">{t('maximum bid')}</span>
                  <span className="wf-v">${bid.max_bid!.toLocaleString()}</span>
                </div>
              )}
              {bid.usable && !carryInBid && (holding > 0 || holdUnknown) && (
                <div className="wf" style={{ opacity: 0.75 }}>
                  <span className="wf-k">{t('holding cost (not in max bid)')}</span>
                  <span className="wf-v" style={{ color: holdUnknown ? 'var(--s5)' : undefined }}>
                    {holdUnknown ? t('not estimated: no holding time is known')
                      : `−$${Math.round(holding).toLocaleString()}`}
                  </span>
                </div>
              )}
            </div>

            {/* The verdict above already prints every blocking reason, and the
                explanation panel below prints them again as caveats. Three
                copies of "no repair estimate" on one screen reads as three
                different problems. */}
          </>
        )}
      </div>

      {dur && (
        <div className="card" style={{ marginTop: 18 }}>
          <h2>{t('How long the money is tied up')}</h2>
          <p className="note">
            {t('Worked out the same way as the sales forecast on the other tabs, so '
               + 'the two cannot tell you different things about this car.')}{' '}
            {tp(evidence(dur.n_at_risk).key, evidence(dur.n_at_risk).vars)}
          </p>
          <SurvivalChart d={dur} />
          <div style={{ marginTop: 10 }}>
            <div className="stat"><span className="k">{t('sells within 3 months')}</span>
              <span className="v">{(dur.p_sells_within_3 * 100).toFixed(0)}%</span></div>
            <div className="stat"><span className="k">{t('never finds a buyer')}</span>
              <span className="v" style={{ color: dur.p_never_sells > 0.25 ? 'var(--s5)' : undefined }}>
                {(dur.p_never_sells * 100).toFixed(0)}%</span></div>
            <div className="stat"><span className="k">{t('months you wait, for the ones that do sell')}</span>
              <span className="v">{dur.expected_months_given_sale?.toFixed(1) ?? '—'}</span></div>
          </div>
        </div>
      )}

      {/* A refused bid has no explanation to show — the reason is already on
          the verdict above, and an empty panel would imply one is missing. */}
      {bid?.explanation && (
        <div style={{ marginTop: 18 }}><ExplainPanel e={bid.explanation} /></div>
      )}
    </>
  );
}
