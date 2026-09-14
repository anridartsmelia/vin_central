import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, waitForWorkerJob } from '../../api/client';
import type { VehicleDetail, AttrValue, RunRow } from '../../api/types';
import { vehicleName, timeAgo } from '../../lib/format';
import { Drawer } from '../../ui/Drawer';
import { Lightbox } from '../../ui/Lightbox';
import { useToast } from '../../ui/Toast';
import { Bolt, Car, Refresh, Copy, ExtLink, History } from '../../ui/icons';
import { AiPanel } from '../ai/AiPanel';

const KIND_ORDER = ['market', 'specs', 'history', 'other'] as const;
const KIND_LABEL: Record<string, string> = {
  market: 'Market & auction', specs: 'Specifications', history: 'History', other: 'Other',
};
const RUN_LABEL: Record<string, string> = {
  collect_vin: 'Checked API Auctions + NHTSA',
  collect_carfax: 'CarFax report',
  collect_autohelperbot: 'AutoHelperBot scrape',
  import_copart: 'Copart CSV import',
  import_iaai: 'IAAI CSV import',
  scrape_copart: 'Copart scrape',
  scrape_iaai: 'IAAI scrape',
};
const humanize = (n: string) => n.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function VehicleDrawer({ vin, onClose }: { vin: string; onClose: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<VehicleDetail | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);

  const load = useCallback(() => {
    api.getVehicle(vin).then(setData).catch((e) => setErr(e.message));
    api.runs(vin).then(setRuns).catch(() => {});
  }, [vin]);
  useEffect(() => { setData(null); setErr(null); load(); }, [load]);

  async function copyVin() {
    try {
      await navigator.clipboard.writeText(vin);
      toast.ok('VIN copied');
    } catch {
      toast.err('Could not copy');
    }
  }

  async function run(kind: string, label: string, fn: () => Promise<unknown>) {
    setBusy(kind);
    toast.info(`${label}…`);
    try {
      await fn();
      toast.ok(`${label} — done.`);
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : `${label} failed.`);
    } finally {
      setBusy(null);
    }
  }

  /** AutoHelperBot runs on the worker fleet: enqueue, then watch the job. */
  async function runAutohelperbot() {
    setBusy('ahb');
    try {
      const r = await api.collectAutohelperbot(vin);
      if (r.cached) {
        toast.ok('AutoHelperBot — already on file.');
        load();
        return;
      }
      if (!r.queued || !r.jobId) {
        toast.info(r.message || 'An AutoHelperBot job is already running.');
        return;
      }
      toast.info('Queued — a worker is scraping AutoHelperBot…');
      const job = await waitForWorkerJob(r.jobId);
      if (job.status === 'success') {
        toast.ok('AutoHelperBot — done.');
        load();
      } else {
        toast.err(job.message || 'AutoHelperBot failed — see Admin → Workers.');
      }
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'AutoHelperBot failed.');
    } finally {
      setBusy(null);
    }
  }

  /**
   * The PDF route is behind the JWT guard, so it cannot be a plain link — the
   * browser would navigate without the Authorization header and get a 401.
   * Fetch it, then hand the tab a blob URL.
   */
  async function openCarfaxPdf() {
    setBusy('pdf');
    // Opened before the await: a window.open() that follows one is unsolicited
    // as far as the popup blocker is concerned.
    const tab = window.open('', '_blank');
    let url: string | null = null;
    try {
      url = URL.createObjectURL(await api.carfaxPdf(vin));
      if (tab) {
        tab.location.href = url;
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `CarFax_${vin}.pdf`;
        a.click();
      }
      // Late revoke: the tab still needs the URL after we stop looking at it.
      window.setTimeout(() => URL.revokeObjectURL(url as string), 60_000);
    } catch (e) {
      tab?.close();
      if (url) URL.revokeObjectURL(url);
      toast.err(e instanceof ApiError ? e.message : 'Could not open the CarFax PDF.');
    } finally {
      setBusy(null);
    }
  }

  const api1 = (data?.apiAuctions as any)?.raw?.[0];
  const hasCarfax = (data?.carfax as any)?.status === 'Success';
  const photos: string[] = [
    ...(api1?.car_photo?.photo ?? []),
    ...(((data?.autohelperbot as any)?.raw?.photos) ?? []),
  ].filter((p, i, a) => p && a.indexOf(p) === i);

  const attrs = data?.attributes ?? {};
  const groups = KIND_ORDER.map((kind) => ({
    kind,
    items: Object.entries(attrs)
      .filter(([, vals]) => (vals[0]?.fieldKind ?? 'other') === kind)
      .sort((a, b) => a[0].localeCompare(b[0])),
  })).filter((g) => g.items.length);

  const copartLots = data?.copartLots ?? [];
  const iaaiLots = data?.iaaiLots ?? [];
  const ahbLink = (data?.autohelperbot as any)?.raw?.auction_link as string | undefined;

  return (
    <Drawer
      title={data ? vehicleName(data.vehicle) : 'Loading…'}
      subtitle={
        <span className="vincopy">
          <span className="mono">{vin}</span>
          <button className="copybtn" onClick={copyVin} title="Copy VIN" aria-label="Copy VIN"><Copy size={13} /></button>
        </span>
      }
      onClose={onClose}
    >
      {err && <div className="empty">{err}</div>}
      {!data && !err && <div className="empty"><span className="spin" /> Loading…</div>}

      {data && (
        <>
          <div className="block">
            <h4><Refresh size={14} /> Run a check &amp; save</h4>
            <div className="actions">
              <button className="btn btn-primary" disabled={!!busy}
                onClick={() => run('collect', 'Collecting every source', () => api.collectVin(vin, true))}
                title="API Auctions, NHTSA, CarFax and AutoHelperBot — re-fetched even if we already have the data. CarFax is billed per report.">
                {busy === 'collect' ? <><span className="spin" /> Collecting…</> : 'Collect all sources'}
              </button>
              <button className="btn ghost" disabled={!!busy} onClick={runAutohelperbot}>
                {busy === 'ahb' ? <><span className="spin" /> AutoHelperBot…</> : 'AutoHelperBot'}
              </button>
              {hasCarfax ? (
                <button className="btn ghost" disabled={!!busy} onClick={openCarfaxPdf}>
                  {busy === 'pdf' ? <><span className="spin" /> Opening…</> : 'CarFax PDF'}
                </button>
              ) : (
                <button className="btn ghost" disabled={!!busy}
                  onClick={() => run('carfax', 'Getting CarFax report', () => api.collectCarfax(vin))}>
                  {busy === 'carfax' ? <><span className="spin" /> CarFax…</> : 'Get CarFax'}
                </button>
              )}
            </div>
          </div>

          <AiPanel vin={vin} />

          {/* Direct links to the auction sites */}
          {(copartLots.length > 0 || iaaiLots.length > 0 || ahbLink) && (
            <div className="block">
              <h4><ExtLink size={14} /> View on auction site</h4>
              <div className="actions">
                {copartLots.map((l: any) => (
                  <a key={`c${l.id}`} className="btn ghost" target="_blank" rel="noreferrer"
                    href={l.lotUrl || `https://www.copart.com/lot/${l.lotNumber}`}>
                    <ExtLink size={14} /> Copart · lot {l.lotNumber}
                  </a>
                ))}
                {iaaiLots.map((l: any) => (
                  <a key={`i${l.id}`} className="btn ghost" target="_blank" rel="noreferrer"
                    href={`https://www.iaai.com/VehicleDetail/${l.stockNumber}~US`}>
                    <ExtLink size={14} /> IAAI · stock {l.stockNumber}
                  </a>
                ))}
                {ahbLink && (
                  <a className="btn ghost" target="_blank" rel="noreferrer" href={ahbLink}>
                    <ExtLink size={14} /> Source auction
                  </a>
                )}
              </div>
            </div>
          )}

          {photos.length > 0 && (
            <div className="block">
              <h4><Car size={14} /> Photos <span className="muted">· {photos.length}</span></h4>
              <div className="photos">
                {photos.slice(0, 9).map((p, i) => (
                  <img key={i} src={p} alt="" loading="lazy" onClick={() => setLightbox(i)} style={{ cursor: 'zoom-in' }} />
                ))}
              </div>
            </div>
          )}

          {groups.map((g) => (
            <div className="block" key={g.kind}>
              <h4><Bolt size={14} /> {KIND_LABEL[g.kind]}</h4>
              {g.items.map(([name, vals]) => (
                <div className="attr" key={name}>
                  <div className="attr-name">{humanize(name)}</div>
                  <div className="attr-vals">
                    {(vals as AttrValue[]).map((v, i) => (
                      <span key={v.source} className={`srcpill ${i === 0 ? 'primary' : ''}`} title={`from ${v.source}`}>
                        <b>{v.source}</b> {v.value}{v.unit ? ` ${v.unit}` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))}

          {/* When the platform gathered data for this VIN */}
          <div className="block">
            <h4><History size={14} /> Check history <span className="muted">· {runs.length}</span></h4>
            {runs.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>No checks recorded yet.</p>}
            {runs.map((r) => (
              <div className="run" key={r.id}>
                <div className="head">
                  <span className={`status ${r.status}`}>{r.status === 'skipped' ? 'already had it' : r.status}</span>
                  <b style={{ fontSize: 13 }}>{RUN_LABEL[r.source] ?? r.source}</b>
                  <span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{timeAgo(r.startedAt)}</span>
                </div>
                {r.message && <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>{r.message}</div>}
              </div>
            ))}
          </div>
        </>
      )}

      {lightbox !== null && photos.length > 0 && (
        <Lightbox images={photos} index={lightbox} onClose={() => setLightbox(null)} />
      )}
    </Drawer>
  );
}
