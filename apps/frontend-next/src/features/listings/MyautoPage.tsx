import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { storageGet, storageSet } from '../../kit/storage';
import { api, waitForWorkerJob } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import { count, date as fmtDate, usd } from '../../kit/fmt';
import type { MyautoAnalytics, MyautoListing, MyautoStats } from '../../legacy/vc/api/types';
import { useToast } from '../../legacy/vc/ui/Toast';
import { Search, Refresh, ExtLink, ListIcon, GridIcon, Car } from '../../legacy/vc/ui/icons';
import { MyautoDrawer } from './MyautoDrawer';
import { useLang } from '../../legacy/vc/ui/lang';
import { CarsHeader, CarsSection, todayIso } from '../../legacy/vc/ui/CarsHeader';
import { Pager } from '../vehicles/VehiclesList';
import { DataTable, RemoteImg } from '../../kit/ui';
import { useCollectStatus, NOT_CONFIGURED_TEXT } from '../../legacy/vc/lib/collectStatus';

/** True below 640 px: the listings table then renders as cards (spec: never a clipped table). */
function useNarrow(px = 640) {
  const q = `(max-width: ${px - 1}px)`;
  const [n, setN] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setN(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return n;
}

// fefix1: separators written by the kit (the same in every browser), not by the browser's own number format.
const money = (n: number | null | undefined) =>
  n == null || !Number.isFinite(Number(n)) ? '—' : usd(Number(n));
const km = (n: number | null | undefined) =>
  n == null || !Number.isFinite(Number(n)) ? '—' : `${count(Number(n))} km`;

/** A card that opens a listing: Enter and Space work as on a button (fefix1: the cards were mouse-only). */
function openProps(onOpen: () => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    onClick: onOpen,
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } },
  };
}

/** Simple horizontal bar — no chart library needed. */
function Bars({
  data, labelKey, valueKey, format, empty,
}: { data: any[]; labelKey: string; valueKey: string; format?: (v: number) => string; empty: string }) {
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0));
  return (
    <div className="bars">
      {data.map((d, i) => {
        const v = Number(d[valueKey]) || 0;
        return (
          <div className="bar-row" key={i}>
            <span className="bar-label">{String(d[labelKey] ?? '—')}</span>
            <span className="bar-track"><span className="bar-fill" style={{ width: `${(v / max) * 100}%` }} /></span>
            <span className="bar-val">{format ? format(v) : count(v)}</span>
          </div>
        );
      })}
      {data.length === 0 && <p className="muted" style={{ fontSize: 13 }}>{empty}</p>}
    </div>
  );
}

/** Year distribution as a compact column chart. */
function YearChart({ data, empty }: { data: { year: number; count: number }[]; empty: string }) {
  const recent = data.filter((d) => d.year >= 2000);
  const max = Math.max(1, ...recent.map((d) => d.count));
  if (!recent.length) return <p className="muted" style={{ fontSize: 13 }}>{empty}</p>;
  return (
    <div className="cols">
      {recent.map((d) => (
        <div className="col" key={d.year} title={`${d.year}: ${d.count}`}>
          <span className="col-fill" style={{ height: `${(d.count / max) * 100}%` }} />
          <span className="col-lbl">{String(d.year).slice(2)}</span>
        </div>
      ))}
    </div>
  );
}

export function MyautoPage() {
  const toast = useToast();
  const { ka } = useLang();
  const L = (en: string, kaS: string) => (ka ? kaS : en);
  const narrow = useNarrow();
  // The demo runs no scrapers: the fetch is refused there, so the button says so before anyone clicks.
  const collect = useCollectStatus();
  const fetchOff = collect?.scrapers === false;
  const noData = L('No data yet.', 'მონაცემები ჯერ არ არის.');
  const [stats, setStats] = useState<MyautoStats | null>(null);
  const [analytics, setAnalytics] = useState<MyautoAnalytics | null>(null);
  const [rows, setRows] = useState<MyautoListing[]>([]);
  const [total, setTotal] = useState(0);
  // fefix1: the listing state is said as it is: loading, failed (with Try again) or really empty. "No listings yet —
  // press Fetch" used to show during the first load and after a failure. Only the newest search/page may write.
  const [listing, setListing] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [listErr, setListErr] = useState<unknown>(null);
  const seq = useRef(0);
  const [page, setPage] = useState(1);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [layout, setLayout] = useState<'grid' | 'table'>(
    () => (storageGet('vp.myauto.layout') as 'grid' | 'table') || 'grid',
  );
  const setLayoutPersist = (l: 'grid' | 'table') => { setLayout(l); storageSet('vp.myauto.layout', l); };

  const load = useCallback(() => {
    api.myautoStats().then(setStats).catch(() => {});
    api.myautoAnalytics().then(setAnalytics).catch(() => {});
    const mine = ++seq.current;
    setListing('loading');
    setListErr(null);
    api.myautoListings(search, page).then(
      (r) => { if (mine === seq.current) { setRows(r.items); setTotal(r.total); setListing('ok'); } },
      (e) => { if (mine === seq.current) { setRows([]); setListErr(e); setListing('failed'); } },
    );
  }, [search, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => setSearch(term.trim()), 350); return () => clearTimeout(t); }, [term]);
  useEffect(() => setPage(1), [search]);

  /** Enqueue a myauto scrape on the worker fleet, then watch the job. */
  async function collectNew() {
    setBusy(true);
    setLastRun(null);
    try {
      const r = await api.myautoCollect(40);
      if (!r.started || !r.jobId) {
        toast.err((!ka && r.message) || L('A run is already in progress.', 'შემოწმება უკვე მიმდინარეობს.'));
        return;
      }
      toast.info(L('Queued — a worker is checking myauto.ge for new listings…', 'რიგშია — myauto.ge-ზე ახალ განცხადებებს ვამოწმებთ…'));
      const job = await waitForWorkerJob(r.jobId);
      if (job.status !== 'success') {
        toast.err((!ka && job.message) || L('Collection failed — see Admin → Workers.', 'შეგროვება ვერ მოხერხდა — იხილეთ ადმინი → Workers.'));
        return;
      }
      const res = (job.result ?? {}) as { pages?: number; ingest?: { created?: number } };
      const created = res.ingest?.created ?? 0;
      const pages = res.pages ?? 0;
      const msg = ka
        ? (created
          ? `დაემატა ${created} ახალი განცხადება (შემოწმდა ${pages} გვერდი).`
          : `ახალი განცხადებები არ არის — ყველაფერი განახლებულია (შემოწმდა ${pages} გვერდი).`)
        : created
          ? `Added ${created} new listing${created === 1 ? '' : 's'} (scanned ${pages} page${pages === 1 ? '' : 's'}).`
          : `No new listings — you're up to date (scanned ${pages} page${pages === 1 ? '' : 's'}).`;
      setLastRun(msg);
      toast.ok(msg);
      load();
    } catch (e) {
      toast.err(errorText(e, { en: 'Collection failed.', ka: 'შეგროვება ვერ მოხერხდა.' }));
    } finally {
      setBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 25));
  const coverage = stats?.catalogueTotal
    ? Math.min(100, Math.round((stats.stored / stats.catalogueTotal) * 100))
    : null;

  return (
    <main className="container">
      <CarsHeader
        tab="myauto"
        title={L('myauto.ge listings', 'myauto.ge განცხადებები')}
        sub={L('Cars for sale in Georgia on myauto.ge — asking price, mileage and the site’s own value estimate.',
          'საქართველოში გასაყიდი მანქანები myauto.ge-ზე — მოთხოვნილი ფასი, გარბენი და საიტის საკუთარი შეფასება.')}
        dataDate={todayIso()}
        source="myauto.ge"
        actions={
          <span className="cars-action">
            <button className="btn btn-primary" onClick={collectNew} disabled={busy || fetchOff}
              aria-describedby={fetchOff ? 'myauto-fetch-off' : undefined}>
              {busy
                ? <><span className="spin" /> {L('Checking for new listings…', 'ახალი განცხადებების შემოწმება…')}</>
                : <><Refresh size={16} /> {L('Fetch new listings', 'ახალი განცხადებების მოტანა')}</>}
            </button>
            {fetchOff && (
              <span id="myauto-fetch-off" className="cars-off-reason">
                {ka ? NOT_CONFIGURED_TEXT.ka : NOT_CONFIGURED_TEXT.en}
                {L(' (no scrapers run here). The listings already held are shown below.',
                  ' (აქ სკრეპერები არ მუშაობს). უკვე შენახული განცხადებები ქვემოთ ჩანს.' /* [native] */)}
              </span>
            )}
          </span>
        }
      />
      {lastRun && <p className="muted" style={{ margin: '-6px 0 14px', fontSize: 13 }}>{lastRun}</p>}

      {/* KPIs (kit StatRow look) */}
      <div className="cars-stats">
        <div className="cars-stat"><span className="cars-stat-val">{stats ? count(stats.stored ?? 0) : '—'}</span><span className="cars-stat-lbl">{L('listings we hold', 'შენახული განცხადება')}</span></div>
        <div className="cars-stat"><span className="cars-stat-val">{stats?.catalogueTotal ? count(stats.catalogueTotal) : '—'}</span><span className="cars-stat-lbl">{L('listed on myauto.ge now', 'ახლა myauto.ge-ზე')}</span>{!stats?.catalogueTotal && <span className="cars-stat-sub">{L('the site total has not been read yet', 'საიტის ჯამი ჯერ არ წაგვიკითხავს')}</span>}</div>
        <div className="cars-stat"><span className="cars-stat-val">{coverage != null ? `${coverage}%` : '—'}</span><span className="cars-stat-lbl">{L('coverage', 'დაფარვა')}</span><span className="cars-stat-sub">{L('share of the site we hold', 'საიტის რა წილი გვაქვს')}</span></div>
        <div className="cars-stat"><span className="cars-stat-val">{stats ? count(stats.withVinPrefix ?? 0) : '—'}</span><span className="cars-stat-lbl">{L('with a partial VIN', 'ნაწილობრივი VIN-ით')}</span><span className="cars-stat-sub">{L('myauto.ge hides the rest of the VIN', 'myauto.ge VIN-ის დანარჩენს მალავს')}</span></div>
      </div>

      {/* Charts */}
      <div className="grid2">
        <div className="card pad">
          <h3 className="cardtitle">{L('Most listed makes', 'ყველაზე ხშირი მარკები')}</h3>
          <Bars data={analytics?.topMakes ?? []} labelKey="make" valueKey="count" empty={noData} />
        </div>
        <div className="card pad">
          <h3 className="cardtitle">{L('Asking price ranges', 'ფასის დიაპაზონები')}</h3>
          <Bars data={analytics?.priceBands ?? []} labelKey="band" valueKey="count" empty={noData} />
        </div>
        <div className="card pad">
          <h3 className="cardtitle">{L('Listings by model year', 'განცხადებები გამოშვების წლის მიხედვით')}</h3>
          <YearChart data={analytics?.byYear ?? []} empty={noData} />
        </div>
        <div className="card pad">
          <h3 className="cardtitle">{L('Priced furthest below the site’s estimate', 'ყველაზე იაფი საიტის შეფასებასთან შედარებით')}</h3>
          <div className="deals">
            {(analytics?.deals ?? []).map((d) => {
              const body = (
                <>
                  <span className="deal-name">{d.year} {d.make} {d.model}</span>
                  <span className="deal-price">{money(d.priceUsd)} <span className="muted">{L('vs est.', 'შეფ.')} {money(d.predictedPrice)}</span></span>
                  <span className="deal-gap">+{money(d.predictedPrice - d.priceUsd)}</span>
                </>
              );
              // fefix1: a deal without a link opens its details here, not this app again in a new tab (href="#").
              return d.url
                ? <a className="deal" key={d.carId} href={d.url} target="_blank" rel="noreferrer">{body}</a>
                : <div className="deal" key={d.carId} style={{ cursor: 'pointer' }} {...openProps(() => setSelected(d.carId))}>{body}</div>;
            })}
            {!analytics?.deals?.length && <p className="muted" style={{ fontSize: 13 }}>{noData}</p>}
          </div>
        </div>
      </div>

      {/* Listings table */}
      <CarsSection
        title={<>{L('Listings', 'განცხადებები')} {listing === 'ok' && <span className="muted mono">· {count(total)}</span>}</>}
        sub={L('Newest first. Tap a listing for its details.', 'ჯერ უახლესი. დააჭირეთ განცხადებას დეტალებისთვის.')}
      >
      <div className="mtoolbar">
        <div className="listsearch" style={{ marginBottom: 0, flex: 1 }}>
          <Search size={20} />
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={L('Search by make or model…', 'ძებნა მარკით ან მოდელით…')} />
          {term && <button className="clear" onClick={() => setTerm('')} aria-label={L('Clear', 'გასუფთავება')}>×</button>}
        </div>
        {!narrow && <div className="seg">
          <button className={layout === 'grid' ? 'active' : ''} onClick={() => setLayoutPersist('grid')} aria-label={L('Grid view', 'ბარათები')}><GridIcon size={16} /></button>
          <button className={layout === 'table' ? 'active' : ''} onClick={() => setLayoutPersist('table')} aria-label={L('Table view', 'ცხრილი')}><ListIcon size={16} /></button>
        </div>}
      </div>

      {listing === 'failed' && <LoadFailed what={L('the listings', 'განცხადებები')} error={listErr} onRetry={load} />}
      {listing === 'loading' && rows.length === 0 && (
        <div className="card"><div className="empty"><span className="spin" /> {L('Loading the listings…', 'განცხადებების ჩატვირთვა…')}</div></div>
      )}
      {listing === 'ok' && rows.length === 0 && (
        <div className="card"><div className="empty">
          <div className="big"><Car size={40} /></div>
          {search
            ? L(`Nothing matches “${search}”.`, `„${search}“ — არაფერი მოიძებნა.`)
            : (fetchOff ? L('No listings are held on this instance.', 'ამ სერვერზე განცხადებები არ ინახება.' /* [native] */) : L('No listings yet — press “Fetch new listings”.', 'განცხადებები ჯერ არ არის — დააჭირეთ „ახალი განცხადებების მოტანა“.'))}
        </div></div>
      )}

      {(layout === 'grid' || narrow) && rows.length > 0 && (
        <div className="lgrid">
          {rows.map((r) => {
            const gap = r.predictedPrice && r.priceUsd ? Number(r.predictedPrice) - Number(r.priceUsd) : null;
            const good = gap != null && Number(r.priceUsd) > 500 && gap > 0;
            return (
              <div className="lcard" key={r.carId} {...openProps(() => setSelected(r.carId))}>
                <div className="lcard-img">
                  <RemoteImg src={r.thumbnail} alt="" fallback={<span className="noimg"><Car size={28} /></span>} />
                  {!!r.photoCount && <span className="imgcount">{r.photoCount} {L('photos', 'ფოტო')}</span>}
                  {r.forRent && <span className="rentflag">{L('rental', 'ქირავდება')}</span>}
                </div>
                <div className="lcard-body">
                  <div className="lcard-title">{r.year} {r.make} {r.model}</div>
                  <div className="lcard-price">
                    <b>{money(r.priceUsd)}</b>
                    {good && <span className="gapbadge">{L('est.', 'შეფ.')} {money(r.predictedPrice)}</span>}
                  </div>
                  <div className="chips">
                    <span className="chip">{km(r.runKm)}</span>
                    {!!r.engineVolume && <span className="chip">{(r.engineVolume / 1000).toFixed(1)}L</span>}
                    {!!r.hp && <span className="chip">{r.hp} {L('hp', 'ცხ.ძ.')}</span>}
                    {r.customsPassed && <span className="chip ok">{L('customs cleared', 'განბაჟებული')}</span>}
                  </div>
                  <div className="lcard-foot">
                    <span className="muted">{r.orderDate ? fmtDate(r.orderDate.slice(0, 10), ka ? 'ka' : 'en') : '—'}</span>
                    {r.vinPrefix && <span className="mono muted">VIN {r.vinPrefix}…</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {layout === 'table' && !narrow && rows.length > 0 && (
        <div className="card cars-mtable">
          <DataTable<MyautoListing>
            caption={L('myauto.ge listings', 'myauto.ge განცხადებები')}
            rows={rows}
            rowKey={(r) => r.carId}
            primary="car"
            onRowClick={(r) => setSelected(r.carId)}
            columns={[
              {
                key: 'car', label: L('Car', 'მანქანა'),
                sortValue: (r) => `${r.make ?? ''} ${r.model ?? ''} ${r.year ?? ''}`,
                render: (r) => (
                  <span className="cars-mcar">
                    <RemoteImg className="tthumb" src={r.thumbnail} alt="" fallback={<span className="tthumb noimg" aria-hidden="true" />} />
                    <span>
                      <b>{r.year} {r.make} {r.model}</b>
                      {r.vinPrefix && <span className="mono muted" style={{ display: 'block', fontSize: 11 }}>VIN {r.vinPrefix}…</span>}
                    </span>
                  </span>
                ),
              },
              { key: 'priceUsd', label: L('Asking price', 'ფასი'), numeric: true, sortValue: (r) => (r.priceUsd == null ? null : Number(r.priceUsd)), render: (r) => money(r.priceUsd) },
              { key: 'predictedPrice', label: L('Site estimate', 'საიტის შეფასება'), numeric: true, sortValue: (r) => (r.predictedPrice == null ? null : Number(r.predictedPrice)), render: (r) => <span className="muted">{money(r.predictedPrice)}</span> },
              { key: 'runKm', label: L('Mileage', 'გარბენი'), numeric: true, sortValue: (r) => (r.runKm == null ? null : Number(r.runKm)), render: (r) => km(r.runKm) },
              { key: 'orderDate', label: L('Listed', 'განთავსდა'), render: (r) => <span className="muted mono" style={{ fontSize: 12 }}>{r.orderDate ? fmtDate(r.orderDate.slice(0, 10), ka ? 'ka' : 'en') : '—'}</span> },
              {
                key: 'url', label: L('On myauto.ge', 'myauto.ge-ზე'), sortable: false,
                render: (r) => (r.url
                  ? <a href={r.url} target="_blank" rel="noreferrer" className="muted" onClick={(e) => e.stopPropagation()}
                      aria-label={L('Open on myauto.ge', 'გახსნა myauto.ge-ზე')}><ExtLink size={15} /></a>
                  : '—'),
              },
            ]}
          />
        </div>
      )}

      {total > 25 && (
        <div className="card" style={{ marginTop: 12 }}>
          <Pager page={page} totalPages={totalPages} setPage={setPage} ka={ka} />
        </div>
      )}
      </CarsSection>

      {selected && <MyautoDrawer carId={selected} onClose={() => setSelected(null)} />}
    </main>
  );
}
