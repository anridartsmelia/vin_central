import { useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { SubmitResult } from '../../api/types';
import { vinCheck, vehicleName } from '../../lib/format';
import { useToast } from '../../ui/Toast';
import { Search, Car, Check } from '../../ui/icons';

const EXAMPLE = '1N4AL3AP8EN388880';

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
        toast.info(`${clean} queued — gathering in the background. Watch “Recent lookups”.`);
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

  return (
    <section className="hero">
      <h1>Look up a car</h1>
      <p className="lead">Paste a VIN to see its history, specs and photos.</p>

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
