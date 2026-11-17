import { useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { useToast } from '../../legacy/vc/ui/Toast';
import { errorText } from '../../legacy/vc/lib/errorText';
import { count } from '../../kit/fmt';
import { useLang, useT, useTp } from '../../kit/i18n';
import { OffNote, useOffReason, useSourceStatus } from './sourceStatus';

/** vin-central's Tools drawer (features/tools), as the #/admin/tools page. */
export function ToolsPanel({ onChanged = () => {} }: { onChanged?: () => void } = {}) {
  const toast = useToast();
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const [busy, setBusy] = useState<string | null>(null);
  // GET /api/collect/status: an instance without scrapers refuses imports and scrapes (503), so both are off here.
  const off = useSourceStatus()?.scrapers === false;
  const offReason = useOffReason();

  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id);
    try { await fn(); } finally { setBusy(null); }
  }

  const importCsv = (src: 'copart' | 'iaai') => run(`imp-${src}`, async () => {
    try {
      const r = await api.importCsv(src);
      toast.ok(tp('Added {n} {source} listings to your cars.', { n: count(Number(r.rows) || 0), source: src.toUpperCase() }));
      onChanged();
    } catch (e) { toast.err(errorText(e, { en: t('Import failed.'), ka: t('Import failed.') })); }
  });

  // Scrapes run on the worker fleet — this enqueues a job on the shared queue
  // (same queue the Admin → Workers "Run now" button and schedules use).
  const scrape = (src: 'copart' | 'iaai') => run(`scr-${src}`, async () => {
    try {
      const r = await api.workerEnqueue(src);
      toast.info(r.enqueued
        ? t('Queued. A worker will fetch the newest listings and add them automatically.')
        : ((lang !== 'ka' && r.message) || tp('A {source} job is already running.', { source: src === 'iaai' ? 'IAAI' : 'Copart' })));
      onChanged();
    } catch (e) { toast.err(errorText(e, { en: t('Could not queue the scraper.'), ka: t('Could not queue the scraper.') })); }
  });

  const dis = !!busy || off;
  const title = off ? offReason : undefined;

  return (
    <>
      <div className="section-title"><h2>{t('Tools')}</h2></div>
      {off && (
        <div style={{ marginBottom: 14 }}>
          <OffNote what={t('Imports and refreshes from Copart and IAAI need the scrapers, which do not run on this instance.')} />
        </div>
      )}
      <div className="tool" style={{ marginBottom: 14 }}>
        <h3>{t('Import a spreadsheet')}</h3>
        <p>{t('Add the latest Copart or IAAI export.')}</p>
        <div className="row">
          <button className="btn btn-soft" disabled={dis} title={title} onClick={() => importCsv('copart')}>
            {busy === 'imp-copart' ? <><span className="spin" /> {t('Importing…')}</> : t('Copart CSV')}
          </button>
          <button className="btn btn-soft" disabled={dis} title={title} onClick={() => importCsv('iaai')}>
            {busy === 'imp-iaai' ? <><span className="spin" /> {t('Importing…')}</> : t('IAAI CSV')}
          </button>
        </div>
      </div>

      <div className="tool">
        <h3>{t('Refresh from source')}</h3>
        <p>{t('A worker fetches the newest listings in the background and adds them for you.')}</p>
        <div className="row">
          <button className="btn btn-ghost" disabled={dis} title={title} onClick={() => scrape('copart')}>Copart</button>
          <button className="btn btn-ghost" disabled={dis} title={title} onClick={() => scrape('iaai')}>IAAI</button>
        </div>
      </div>
    </>
  );
}
