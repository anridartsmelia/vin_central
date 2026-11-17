import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { storageGet, storageSet } from '../../kit/storage';
import { api } from '../../legacy/vc/api/client';
import type { VehicleList, VehicleListItem } from '../../legacy/vc/api/types';
import { vehicleName, timeAgo } from '../../legacy/vc/lib/format';
import { Search, Chevron, Car, ListIcon, GridIcon } from '../../legacy/vc/ui/icons';
import { useT, type UiKey } from '../../legacy/vc/ui/strings';
import { useLang } from '../../legacy/vc/ui/lang';
import { CarsSection } from '../../legacy/vc/ui/CarsHeader';
import RemoteImg from '../../kit/ui/RemoteImg';
import { count } from '../../kit/fmt';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';

/** A row or card that opens a car: Enter and Space work as they do on a button (fefix1: they were mouse-only). */
function openProps(onOpen: () => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    onClick: onOpen,
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } },
  };
}

type SrcKey = keyof VehicleListItem['sources'];
// Badges name what we hold about the car, not the system that supplied it:
// "AHB" told the reader nothing they could act on.
const SRC: { key: SrcKey; label: UiKey | null; fixed?: string }[] = [
  { key: 'copart', label: null, fixed: 'Copart' },
  { key: 'iaai', label: null, fixed: 'IAAI' },
  { key: 'apiauctions', label: 'srcHistory' },
  { key: 'nhtsa', label: 'srcSpecs' },
  { key: 'carfax', label: null, fixed: 'CarFax' },
  { key: 'autohelperbot', label: 'srcListing' },
];
// Filter chips → backend `source` value.
const FILTERS: { value: string; label: UiKey | null; fixed?: string }[] = [
  { value: '', label: 'filterAll' },
  { value: 'copart', label: null, fixed: 'Copart' },
  { value: 'iaai', label: null, fixed: 'IAAI' },
  { value: 'apiauctions', label: 'hasHistory' },
  { value: 'nhtsa', label: 'hasSpecs' },
  { value: 'carfax', label: 'hasCarfax' },
  { value: 'autohelperbot', label: 'hasListing' },
];

/** What we hold for this car, named for the reader rather than the system. */
function Badges({ v }: { v: VehicleListItem }) {
  const t = useT();
  return (
    <>
      {SRC.map((s) => {
        const val = v.sources[s.key];
        const on = typeof val === 'number' ? val > 0 : !!val;
        return on ? (
          <span key={s.key} className="badge on">{s.fixed ?? t(s.label!)}</span>
        ) : null;
      })}
    </>
  );
}

function Avatar({ v }: { v: VehicleListItem }) {
  const initials = <div className="avatar">{(v.make || '?').slice(0, 2).toUpperCase()}</div>;
  return <RemoteImg className="thumb" src={v.thumbnail} alt="" fallback={initials} />;
}

type Layout = 'list' | 'cards';

export function VehiclesList({
  refreshKey,
  onSelect,
}: {
  refreshKey: number;
  onSelect: (vin: string) => void;
}) {
  const t = useT();
  const { ka } = useLang();
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<VehicleList | null>(null);
  const [loading, setLoading] = useState(true);
  // fefix1: a failed load is said (with Try again) instead of an empty screen, and it clears the rows of the page before.
  const [err, setErr] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  // Below 640 px the filter chips fold into a "Filters" button instead of scrolling sideways.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [layout, setLayout] = useState<Layout>(
    () => (storageGet('vp.vehicles.layout') as Layout) || 'list',
  );

  function setLayoutPersist(l: Layout) {
    setLayout(l);
    storageSet('vp.vehicles.layout', l);
  }

  // Debounced live search — no button needed.
  useEffect(() => {
    const t = setTimeout(() => setSearch(term.trim()), 350);
    return () => clearTimeout(t);
  }, [term]);

  useEffect(() => setPage(1), [search, source]);

  useEffect(() => {
    // Only the newest request may write: a slow answer for an older search or page never replaces a newer one.
    const mine = ++seq.current;
    setLoading(true);
    setErr(null);
    api.listVehicles(search, page, source).then(
      (d) => { if (mine === seq.current) { setData(d); setLoading(false); } },
      (e) => { if (mine === seq.current) { setData(null); setErr(e); setLoading(false); } },
    );
  }, [search, source, page, refreshKey, tick]);
  const retry = () => setTick((n) => n + 1);
  // While another page or search loads, the rows on screen are the old ones: dimmed, and marked busy.
  const stale = loading && !!data;

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <CarsSection
      flush
      title={<>{t('yourCars')} {data ? <span className="muted mono">· {count(data.total)}</span> : null}</>}
      sub={ka ? 'ძებნა და გაფილტვრა იმის მიხედვით, რა მონაცემები გვაქვს მანქანაზე.' /* [native] */ : 'Search, or filter by what we hold about each car.'}
    >
      <div style={{ padding: '12px 16px 0' }}>

      <div className="listsearch">
        <Search size={20} />
        <input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={t('searchCars')}
        />
        {term && <button className="clear" onClick={() => setTerm('')} aria-label={ka ? 'გასუფთავება' : 'Clear'}>×</button>}
      </div>

      <div className={`toolbar cars-filters${filtersOpen ? ' open' : ''}`}>
        <button type="button" className="btn ghost cars-filters-toggle" aria-expanded={filtersOpen}
          aria-controls="cars-filter-chips" onClick={() => setFiltersOpen((o) => !o)}>
          {ka ? 'ფილტრები' /* [native] */ : 'Filters'}
          {source ? <span className="cars-filters-on"> · {(() => { const f = FILTERS.find((x) => x.value === source); return f ? (f.fixed ?? t(f.label!)) : source; })()}</span> : null}
          <Chevron size={14} />
        </button>
        <div className="chips-row" id="cars-filter-chips">
          {FILTERS.map((f) => (
            <button
              key={f.value || 'all'}
              className={`fchip ${source === f.value ? 'active' : ''}`}
              aria-pressed={source === f.value}
              onClick={() => { setSource(f.value); setFiltersOpen(false); }}
            >
              {f.fixed ?? t(f.label!)}
            </button>
          ))}
        </div>
        <div className="grow" />
        <div className="seg" role="group" aria-label={ka ? 'ხედი' : 'Layout'}>
          <button className={layout === 'list' ? 'active' : ''} onClick={() => setLayoutPersist('list')} aria-label={ka ? 'სია' : 'List view'}><ListIcon size={16} /></button>
          <button className={layout === 'cards' ? 'active' : ''} onClick={() => setLayoutPersist('cards')} aria-label={ka ? 'ბარათები' : 'Card view'}><GridIcon size={16} /></button>
        </div>
      </div>
      </div>

      {err != null && (
        <div style={{ padding: '0 16px 12px' }}>
          <LoadFailed what={ka ? 'მანქანების სია' /* [native] */ : 'the car list'} error={err} onRetry={retry} />
        </div>
      )}

      {/* LIST */}
      {layout === 'list' && (
        <div className="card" aria-busy={loading} style={stale ? { opacity: 0.55 } : undefined}>
          {loading && !data && <p className="muted" style={{ padding: '10px 16px 0', fontSize: 13 }}>{ka ? 'მანქანების ჩატვირთვა…' : 'Loading the cars…'}</p>}
          {loading && !data && [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" />)}
          {data?.items.map((v) => (
            <div key={v.vin} className="vrow" {...openProps(() => onSelect(v.vin))}>
              <Avatar v={v} />
              <div className="grow">
                <div className="name">{vehicleName(v)}</div>
                <div className="vin">{v.vin} · {timeAgo(v.lastUpdated)}</div>
              </div>
              <div className="badges"><Badges v={v} /></div>
              <Chevron size={18} />
            </div>
          ))}
          <EmptyRow data={data} loading={loading} search={search} source={source} onReset={() => { setTerm(''); setSearch(''); setSource(''); setPage(1); }} />
          {pager(data, page, totalPages, setPage, ka)}
        </div>
      )}

      {/* CARDS */}
      {layout === 'cards' && (
        <div style={{ padding: '0 16px 16px' }}>
          <div className="cards" aria-busy={loading} style={stale ? { opacity: 0.55 } : undefined}>
            {data?.items.map((v) => (
              <div key={v.vin} className="vcard" {...openProps(() => onSelect(v.vin))}>
                {v.thumbnail
                  ? <RemoteImg className="cover" src={v.thumbnail} alt="" />
                  : null}
                <div className="top">
                  {!v.thumbnail && <div className="avatar">{(v.make || '?').slice(0, 2).toUpperCase()}</div>}
                  <div style={{ minWidth: 0 }}>
                    <div className="name">{vehicleName(v)}</div>
                    <div className="vin">{v.vin}</div>
                  </div>
                </div>
                <div className="badges" style={{ justifyContent: 'flex-start' }}><Badges v={v} /></div>
                <div className="foot">
                  <span className="muted" style={{ fontSize: 12 }}>{timeAgo(v.lastUpdated)}</span>
                  <Chevron size={16} />
                </div>
              </div>
            ))}
          </div>
          {data && data.items.length === 0 && !loading && (
            <div className="card"><EmptyRow data={data} loading={loading} search={search} source={source} onReset={() => { setTerm(''); setSearch(''); setSource(''); setPage(1); }} /></div>
          )}
          {data && data.total > data.pageSize && <div className="card" style={{ marginTop: 12 }}>{pager(data, page, totalPages, setPage, ka)}</div>}
        </div>
      )}
    </CarsSection>
  );
}

/**
 * Nothing to show, and what to do about it.
 *
 * An empty screen is an invitation to act, so each case says what happened and
 * offers the one move that fixes it. The reset used to call `location.reload()`
 * — throwing the whole page away to clear a text box, which also lost the
 * reader's place and their language.
 */
function EmptyRow({
  data, loading, search, source, onReset,
}: {
  data: VehicleList | null;
  loading: boolean;
  search: string;
  source: string;
  onReset: () => void;
}) {
  const t = useT();
  if (!data || data.items.length > 0 || loading) return null;
  const filtered = !!(search || source);
  return (
    <div className="empty">
      <div className="big"><Car size={40} /></div>
      <b>{filtered ? t('noMatches') : t('noCarsYet')}</b>
      <span>{filtered ? t('noMatchesBody') : t('noCarsYetBody')}</span>
      {filtered && (
        <button className="btn ghost" onClick={onReset}>{t('filterAll')}</button>
      )}
    </div>
  );
}

function pager(data: VehicleList | null, page: number, totalPages: number, setPage: (f: (p: number) => number) => void, ka = false) {
  if (!data || data.total <= data.pageSize) return null;
  return <Pager page={page} totalPages={totalPages} setPage={setPage} ka={ka} />;
}

/** Previous / next with "page N of M", in the reader's language. Shared with myauto.ge. */
export function Pager({ page, totalPages, setPage, ka }: {
  page: number; totalPages: number; setPage: (f: (p: number) => number) => void; ka: boolean;
}) {
  return (
    <div className="pager">
      <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{ka ? '← წინა' : '← Prev'}</button>
      <span className="mono">{ka ? `გვერდი ${page} / ${totalPages}` : `Page ${page} of ${totalPages}`}</span>
      <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>{ka ? 'შემდეგი →' : 'Next →'}</button>
    </div>
  );
}
