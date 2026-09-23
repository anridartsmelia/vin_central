import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, waitForWorkerJob } from '../../api/client';
import type { VehicleDetail, AttrValue, RunRow } from '../../api/types';
import { vehicleName, timeAgo } from '../../lib/format';
import { Drawer } from '../../ui/Drawer';
import { Fold } from '../../ui/Fold';
import { Term } from '../../ui/Term';
import type { GlossaryKey } from '../../lib/glossary';
import { useT } from '../../ui/strings';
import { SourceValue } from './SourceValue';
import { Lightbox } from '../../ui/Lightbox';
import { useToast } from '../../ui/Toast';
import { Bolt, Car, Refresh, Copy, ExtLink, History } from '../../ui/icons';
import { AiPanel } from '../ai/AiPanel';
import { useModules } from '../../ui/layout';
import { useLang } from '../../ui/lang';
import type { ResolvedModule } from '../../ui/modules';

/**
 * One drawer module: a plain card, or a fold.
 *
 * Which of the two is the whole of what `open` means here. A module configured
 * open is a card with its contents on show — there is nothing to reveal, so
 * there is no chevron. A module configured closed is a fold, and then the hint
 * earns its place: a heading on its own makes you open a block to find out
 * whether you needed to, which is worse than leaving it open.
 *
 * `title` overrides the module's label for the attribute groups, where one
 * module produces several cards and each names its own kind.
 */
function DrawerBlock({
  mod,
  icon,
  badge,
  title,
  children,
}: {
  mod: ResolvedModule;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  title?: string;
  children: React.ReactNode;
}) {
  const { lang } = useLang();
  const label = title ?? mod.label(lang);

  if (!mod.open) {
    return (
      <Fold title={label} hint={mod.hint(lang)} icon={icon} badge={badge}>
        {children}
      </Fold>
    );
  }

  return (
    <div className="block">
      <h4>
        {icon} {label}
        {badge != null && <span className="muted"> · {badge}</span>}
      </h4>
      {children}
    </div>
  );
}

const KIND_ORDER = ['market', 'specs', 'history', 'other'] as const;
const KIND_LABEL: Record<string, string> = {
  market: 'Market & auction', specs: 'Specifications', history: 'History', other: 'Other',
};
const RUN_LABEL: Record<string, string> = {
  // collect_vin has run all four per-VIN sources since the collection change;
  // the old label named only the two it used to do.
  collect_vin: 'Collected every source',
  collect_carfax: 'CarFax report',
  collect_autohelperbot: 'AutoHelperBot scrape',
  import_copart: 'Copart CSV import',
  import_iaai: 'IAAI CSV import',
  scrape_copart: 'Copart scrape',
  scrape_iaai: 'IAAI scrape',
};
const humanize = (n: string) => n.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Attribute names that are trade jargon rather than plain words. The rest are
 * self-explanatory ("Colour", "Year") and get no underline — an interface where
 * everything is annotated is one where nothing is.
 */
const FIELD_TERM: Record<string, GlossaryKey> = {
  primary_damage: 'primaryDamage',
  secondary_damage: 'secondaryDamage',
  title: 'salvageTitle',
  mileage: 'odometerRollback',
  seller: 'consignor',
  consignor: 'consignor',
};

/**
 * Turn a run's raw message into something a non-engineer can act on.
 *
 * This list previously showed users `Page.goto: net::ERR_NAME_NOT_RESOLVED at
 * https://autohelperbot.com/en/login`, `Scraper exited 3.` and
 * `report saved (666318 bytes)`. Each pattern below is a failure actually seen
 * in this table; anything unmatched falls through unchanged rather than being
 * hidden, because an unexplained message still beats no message.
 */
const RUN_MESSAGE_RULES: { match: RegExp; text: (m: RegExpMatchArray) => string }[] = [
  { match: /ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/i,
    text: () => 'Could not reach the site — the worker needs the office VPN.' },
  { match: /ERR_CONNECTION_REFUSED|ECONNREFUSED/i,
    text: () => 'The site refused the connection — it may be down, or the VPN is off.' },
  { match: /Scraper exited (\d+)/i,
    text: (m) => `The scraper stopped unexpectedly (code ${m[1]}) — see Admin → Workers.` },
  { match: /Timed out waiting for CarFax/i,
    text: () => 'CarFax did not return a report in time — try again later.' },
  { match: /CarFax reported status: Failed/i,
    text: () => 'CarFax has no report for this VIN.' },
  { match: /report saved \((\d+) bytes\)/i,
    text: (m) => `CarFax report saved (${Math.round(Number(m[1]) / 1024)} KB).` },
  { match: /^status: (ready|partial|error|pending|gathering)$/i,
    text: (m) => ({ ready: 'All sources collected.', partial: 'Collected, but some sources failed.',
                    error: 'No source could be collected.', pending: 'Queued.',
                    gathering: 'Collecting…' }[m[1].toLowerCase()] ?? m[0]) },
  { match: /served from database \(no fetch\)/i,
    text: () => 'Already had everything — nothing re-fetched.' },
  { match: /cached (record|report) reused/i,
    text: () => 'Already on file — not fetched again.' },
  { match: /scraped \((\d+) photos?\)/i,
    text: (m) => (m[1] === '0' ? 'Scraped, but no photos were found.' : `Scraped ${m[1]} photo(s).`) },
  { match: /spend cap/i,
    text: () => 'Monthly spend cap reached — raise it in Admin → Settings.' },
];

function runMessage(raw: string): string {
  for (const r of RUN_MESSAGE_RULES) {
    const m = raw.match(r.match);
    if (m) return r.text(m);
  }
  return raw;
}

export function VehicleDrawer({ vin, onClose }: { vin: string; onClose: () => void }) {
  const toast = useToast();
  const modules = useModules('drawer');
  const t = useT();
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
          {modules.map((m) => {
            if (!m.show) return null;

            // The assessment renders its own card and is the reason the drawer
            // opens, so it is placed rather than wrapped.
            if (m.id === 'ai_panel') return <AiPanel key={m.id} vin={vin} />;

            if (m.id === 'collect') {
              return (
                <DrawerBlock key={m.id} mod={m} icon={<Refresh size={14} />}>
            <div className="actions">
              <button className="btn btn-primary" disabled={!!busy}
                onClick={() => run('collect', 'Collecting every source', () => api.collectVin(vin, true))}
                title="Re-fetches API Auctions, NHTSA, CarFax and AutoHelperBot even if we already hold them. CarFax is billed per report.">
                {busy === 'collect'
                  ? <><span className="spin" /> Collecting…</>
                  : <>Collect all sources <span className="btn-cost">~$1</span></>}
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
                  title="CarFax charges about $1 per report."
                  onClick={() => run('carfax', 'Getting CarFax report', () => api.collectCarfax(vin))}>
                  {busy === 'carfax'
                    ? <><span className="spin" /> CarFax…</>
                    : <>Get CarFax <span className="btn-cost">~$1</span></>}
                </button>
              )}
            </div>
            <p className="block-hint">{t('collectHint')}</p>
                </DrawerBlock>
              );
            }

            if (m.id === 'auction_links') {
              if (!copartLots.length && !iaaiLots.length && !ahbLink) return null;
              return (
                <DrawerBlock key={m.id} mod={m} icon={<ExtLink size={14} />}>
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
                </DrawerBlock>
              );
            }

            if (m.id === 'photos') {
              if (!photos.length) return null;
              return (
                <DrawerBlock key={m.id} mod={m} icon={<Car size={14} />} badge={photos.length}>
            <div className="photos">
              {photos.slice(0, 9).map((p, i) => (
                <img key={i} src={p} alt="" loading="lazy" onClick={() => setLightbox(i)} style={{ cursor: 'zoom-in' }} />
              ))}
            </div>
                </DrawerBlock>
              );
            }

            // One card per group, so folding this module folds each group
            // separately rather than burying four of them behind one chevron.
            if (m.id === 'attributes') {
              return groups.map((g) => (
                <DrawerBlock
                  key={`${m.id}:${g.kind}`}
                  mod={m}
                  icon={<Bolt size={14} />}
                  title={KIND_LABEL[g.kind]}
                >
                {g.items.map(([name, vals]) => (
                  <div className="attr" key={name}>
                    <div className="attr-name">
                      {FIELD_TERM[name] ? (
                        <Term k={FIELD_TERM[name]}>{humanize(name)}</Term>
                      ) : (
                        humanize(name)
                      )}
                    </div>
                    <div className="attr-vals">
                      <SourceValue values={vals as AttrValue[]} />
                    </div>
                  </div>
                ))}
                </DrawerBlock>
              ));
            }

            if (m.id === 'history') {
              return (
                <DrawerBlock key={m.id} mod={m} icon={<History size={14} />} badge={runs.length || undefined}>
          {runs.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{t('noChecks')}</p>}
          {runs.map((r) => (
            <div className="run" key={r.id}>
              <div className="head">
                <span className={`status ${r.status}`}>{r.status === 'skipped' ? 'already had it' : r.status}</span>
                <b style={{ fontSize: 13 }}>{RUN_LABEL[r.source] ?? r.source}</b>
                <span className="muted" style={{ marginLeft: 'auto', fontSize: 12 }}>{timeAgo(r.startedAt)}</span>
              </div>
              {r.message && (
                <div className="muted" style={{ fontSize: 12, marginTop: 3 }} title={r.message}>
                  {runMessage(r.message)}
                </div>
              )}
            </div>
          ))}
                </DrawerBlock>
              );
            }

            return null;
          })}
        </>
      )}

      {lightbox !== null && photos.length > 0 && (
        <Lightbox images={photos} index={lightbox} onClose={() => setLightbox(null)} />
      )}
    </Drawer>
  );
}
