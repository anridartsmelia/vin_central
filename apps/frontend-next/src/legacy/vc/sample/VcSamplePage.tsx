import { useEffect, useState } from 'react';
import VcScope from '../VcScope';
import { api, ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useLang } from '../ui/lang';
import { useT } from '../ui/strings';
import { Fold } from '../ui/Fold';
import { Car } from '../ui/icons';
import { useToast } from '../ui/Toast';

/**
 * The foundation's proof, at #/vc-sample: vin-central components
 * (Fold, icons, Toast, strings) inside VcScope, the AuthContext shim, the language bridge, and
 * one call through the adapted client: GET /api/vehicles -> total.
 * Delete this file and src/features/vc-sample/ once real screens are ported.
 */
function Sample() {
  const { user, can } = useAuth();
  const { lang, ka } = useLang();
  const tr = useT();
  const toast = useToast();
  const [total, setTotal] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.listVehicles('', 1)
      .then((r) => { if (live) setTotal(r.total); })
      .catch((e: unknown) => {
        if (!live) return;
        const m = e instanceof ApiError ? `${e.message}${e.code ? ` (${e.code})` : ''}${e.rid ? ` [rid ${e.rid}]` : ''}` : String(e);
        setErr(m);
      });
    return () => { live = false; };
  }, []);

  return (
    <div className="vc-sample" data-testid="vc-sample" style={{ maxWidth: 720, margin: '24px auto', padding: '0 16px' }}>
      <div className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Car size={22} />
          <h2 style={{ margin: 0 }}>{tr('navVehicles')}</h2>
        </div>
        <p data-testid="vc-sample-total" style={{ fontSize: 28, fontWeight: 700, margin: '12px 0' }}>
          {err ? <span style={{ color: 'var(--bad)' }}>{err}</span> : total === null ? '…' : total.toLocaleString(ka ? 'ka-GE' : 'en-US')}
        </p>
        <p data-testid="vc-sample-meta" style={{ color: 'var(--ink-soft)' }}>
          lang={lang} · user={user?.email ?? '-'} · role={user?.role ?? '-'} · admin={String(can('admin', 'superadmin'))}
        </p>
        <button className="btn" type="button" onClick={() => toast.info(tr('refresh'))}>{tr('refresh')}</button>
      </div>
      <Fold title={tr('tools')}>
        <p data-testid="vc-sample-fold">{user?.email ?? ''}</p>
      </Fold>
    </div>
  );
}

/** The page: everything vin-central inside VcScope (scope, stylesheet, ToastProvider). */
export default function VcSamplePage() {
  return <VcScope><Sample /></VcScope>;
}
