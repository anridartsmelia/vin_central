import { useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { SubmitResult } from '../../api/types';
import { vinCheck, vehicleName } from '../../lib/format';
import { useToast } from '../../ui/Toast';
import { Search, Car, Check } from '../../ui/icons';

const EXAMPLE = '1N4AL3AP8EN388880';

/** The three structural blocks of a VIN, by character position. */
const VIN_SEGMENTS: { label: string; length: number }[] = [
  { label: 'WMI', length: 3 },
  { label: 'VDS', length: 6 },
  { label: 'VIS', length: 8 },
];

/**
 * Live position ruler under the input: one cell per VIN character, grouped
 * into WMI / VDS / VIS. Cells fill as you type; the tone tracks the same
 * validity state as the hint text below it.
 */
function VinRuler({ filled, tone }: { filled: number; tone: string }) {
  let offset = 0;
  return (
    <div className={`vinruler ${tone}`} aria-hidden="true">
      {VIN_SEGMENTS.map((seg) => {
        const start = offset;
        offset += seg.length;
        return (
          <div className="vr-seg" key={seg.label}>
            <div className="vr-cells">
              {Array.from({ length: seg.length }, (_, i) => (
                <span key={i} className={`vr-cell ${start + i < filled ? 'fill' : ''}`} />
              ))}
            </div>
            <span className="vr-lbl">{seg.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function CollectHero({ onCollected }: { onCollected: (vin: string) => void }) {
  const toast = useToast();
  const [vin, setVin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  const check = vinCheck(vin);
  const clean = vin.trim().toUpperCase();

  async function lookup() {
    if (clean.length < 6) {
      toast.err('Enter a full VIN to collect.');
      return;
    }
    setBusy(true);
    toast.info(`Looking up ${clean}…`);
    try {
      const res = await api.submitVin(clean);
      setResult(res);
      if (res.existing) {
        toast.ok(`${vehicleName(res.vehicle)} — already on file, shown from our database.`);
      } else if (res.accepted) {
        toast.info(
          `${clean} queued — collecting API Auctions, NHTSA, CarFax and AutoHelperBot in ` +
            `the background. Watch “Recent lookups”.`,
        );
      } else {
        toast.info(`${clean} is already being gathered.`);
      }
      onCollected(clean);
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Lookup failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const rulerTone = busy ? 'busy' : !clean ? '' : check.ok ? 'ok' : 'bad';

  return (
    <section className="hero">
      <p className="eyebrow">Copart · IAAI · myauto.ge</p>
      <h1>Look up a car</h1>
      <p className="lead">
        Paste a VIN. Every source is collected — auction records, the NHTSA decode, CarFax and
        AutoHelperBot — so the car is ready to assess.
      </p>

      <div className="searchcard">
        <div className="searchrow">
          <Search size={22} />
          <input
            value={vin}
            onChange={(e) => setVin(e.target.value.toUpperCase())}
            placeholder="Enter VIN"
            maxLength={17}
            spellCheck={false}
            autoFocus
            onKeyDown={(e) => e.key === 'Enter' && !busy && lookup()}
          />
          <button className="btn btn-primary btn-lg" onClick={lookup} disabled={busy}>
            {busy ? <><span className="spin" /> Looking…</> : 'Look up'}
          </button>
        </div>
        <VinRuler filled={clean.length} tone={rulerTone} />
        {(check.hint || !vin) && (
          <div className={`hint ${check.hint ? (check.ok ? 'ok' : 'bad') : 'neutral'}`}>
            {check.hint || <button className="example-link" onClick={() => setVin(EXAMPLE)}>Try an example</button>}
          </div>
        )}
      </div>

      {result && !busy && (
        <div className="resultbar">
          {result.existing ? <Check size={16} /> : <span className="spin" />}
          <b>{result.existing ? vehicleName(result.vehicle) : `${result.vin} — gathering…`}</b>
          <button className="btn btn-soft" onClick={() => onCollected(result.vin)}>
            <Car size={16} /> View report
          </button>
        </div>
      )}
    </section>
  );
}
