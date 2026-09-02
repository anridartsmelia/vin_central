import { useState } from 'react';
import { api, ApiError } from '../../api/client';
import { Drawer } from '../../ui/Drawer';
import { useToast } from '../../ui/Toast';

export function ToolsDrawer({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id);
    try { await fn(); } finally { setBusy(null); }
  }

  const importCsv = (src: 'copart' | 'iaai') => run(`imp-${src}`, async () => {
    try {
      const r = await api.importCsv(src);
      toast.ok(`Added ${r.rows.toLocaleString()} ${src.toUpperCase()} listings to your cars.`);
      onChanged();
    } catch (e) { toast.err(e instanceof ApiError ? e.message : 'Import failed.'); }
  });

  // Scrapes run on the worker fleet — this enqueues a job on the shared queue
  // (same queue the Admin → Workers "Run now" button and schedules use).
  const scrape = (src: 'copart' | 'iaai') => run(`scr-${src}`, async () => {
    try {
      const r = await api.workerEnqueue(src);
      toast.info(r.enqueued
        ? 'Queued — a worker will grab the newest listings and add them automatically.'
        : (r.message || `A ${src} job is already running.`));
      onChanged();
    } catch (e) { toast.err(e instanceof ApiError ? e.message : 'Could not queue the scraper.'); }
  });

  return (
    <Drawer title="Tools" onClose={onClose}>
      <div className="tool" style={{ marginBottom: 14 }}>
        <h3>Import a spreadsheet</h3>
        <p>Add the latest Copart or IAAI export.</p>
        <div className="row">
          <button className="btn btn-soft" disabled={!!busy} onClick={() => importCsv('copart')}>
            {busy === 'imp-copart' ? <><span className="spin" /> Importing…</> : 'Copart CSV'}
          </button>
          <button className="btn btn-soft" disabled={!!busy} onClick={() => importCsv('iaai')}>
            {busy === 'imp-iaai' ? <><span className="spin" /> Importing…</> : 'IAAI CSV'}
          </button>
        </div>
      </div>

      <div className="tool">
        <h3>Refresh from source</h3>
        <p>A worker grabs the newest listings in the background and adds them for you.</p>
        <div className="row">
          <button className="btn btn-ghost" disabled={!!busy} onClick={() => scrape('copart')}>Copart</button>
          <button className="btn btn-ghost" disabled={!!busy} onClick={() => scrape('iaai')}>IAAI</button>
        </div>
      </div>
    </Drawer>
  );
}
