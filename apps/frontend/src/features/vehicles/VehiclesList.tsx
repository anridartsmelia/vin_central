import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import type { VehicleList, VehicleListItem } from '../../api/types';
import { vehicleName, timeAgo } from '../../lib/format';
import { Search, Chevron, Car, ListIcon, GridIcon } from '../../ui/icons';
import { useT, type UiKey } from '../../ui/strings';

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
  if (v.thumbnail) return <img className="thumb" src={v.thumbnail} alt="" loading="lazy" />;
  return <div className="avatar">{(v.make || '?').slice(0, 2).toUpperCase()}</div>;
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
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<VehicleList | null>(null);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState<Layout>(
    () => (localStorage.getItem('vc.layout') as Layout) || 'list',
  );

  function setLayoutPersist(l: Layout) {
    setLayout(l);
    localStorage.setItem('vc.layout', l);
  }

  // Debounced live search — no button needed.
  useEffect(() => {
    const t = setTimeout(() => setSearch(term.trim()), 350);
    return () => clearTimeout(t);
  }, [term]);

  useEffect(() => setPage(1), [search, source]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.listVehicles(search, page, source)
      .then((d) => alive && setData(d))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [search, source, page, refreshKey]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <div className="section-title">
        <h2>{t('yourCars')} {data ? <span className="muted">· {data.total.toLocaleString()}</span> : null}</h2>
      </div>

      <div className="listsearch">
        <Search size={20} />
        <input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={t('searchCars')}
        />
        {term && <button className="clear" onClick={() => setTerm('')} aria-label="Clear">×</button>}
      </div>

      <div className="toolbar">
        <div className="chips-row">
          {FILTERS.map((f) => (
            <button
              key={f.value || 'all'}
              className={`fchip ${source === f.value ? 'active' : ''}`}
              onClick={() => setSource(f.value)}
            >
              {f.fixed ?? t(f.label!)}
            </button>
          ))}
        </div>
        <div className="grow" />
        <div className="seg" role="group" aria-label="Layout">
          <button className={layout === 'list' ? 'active' : ''} onClick={() => setLayoutPersist('list')} aria-label="List view"><ListIcon size={16} /></button>
          <button className={layout === 'cards' ? 'active' : ''} onClick={() => setLayoutPersist('cards')} aria-label="Card view"><GridIcon size={16} /></button>
        </div>
      </div>

      {/* LIST */}
      {layout === 'list' && (
        <div className="card">
          {loading && !data && [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" />)}
          {data?.items.map((v) => (
            <div key={v.vin} className="vrow" onClick={() => onSelect(v.vin)}>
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
          {pager(data, page, totalPages, setPage)}
        </div>
      )}

      {/* CARDS */}
      {layout === 'cards' && (
        <>
          <div className="cards">
            {data?.items.map((v) => (
              <div key={v.vin} className="vcard" onClick={() => onSelect(v.vin)}>
                {v.thumbnail
                  ? <img className="cover" src={v.thumbnail} alt="" loading="lazy" />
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
          {data && data.total > data.pageSize && <div className="card" style={{ marginTop: 12 }}>{pager(data, page, totalPages, setPage)}</div>}
        </>
      )}
    </>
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

function pager(data: VehicleList | null, page: number, totalPages: number, setPage: (f: (p: number) => number) => void) {
  if (!data || data.total <= data.pageSize) return null;
  return (
    <div className="pager">
      <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Prev</button>
      <span>Page {page} of {totalPages}</span>
      <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next →</button>
    </div>
  );
}
