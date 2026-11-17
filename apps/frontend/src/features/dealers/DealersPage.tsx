import { useEffect, useState } from 'react';
import './dealers.css';
import { dealersApi, type DealerList, type DealersMeta } from './api';
import { StateBox, StatusPill, Tip, day, num, useFetch, useL, when, STATUS_WORDS } from './ui';
import { DealerProfileView } from './DealerProfile';
import { EvalPage } from './EvalPage';
import { UnitPageView } from './UnitPage';
import { SegmentsPage } from './SegmentsPage';
import { Search } from '../../ui/icons';
import { useLang } from '../../ui/lang';

export type DealerView =
  | { kind: 'list' }
  | { kind: 'dealer'; id: string }
  | { kind: 'unit'; unit: string }
  | { kind: 'segments' }
  | { kind: 'eval' };

export interface Nav {
  go: (v: DealerView) => void;
  back: () => void;
}

/**
 * Dealers — internal dealer intelligence for Caucasus Auto managers, Georgia only.
 * One tab, five screens, navigated in place with a back stack.
 */
export function DealersPage() {
  const [stack, setStack] = useState<DealerView[]>([{ kind: 'list' }]);
  const view = stack[stack.length - 1];
  const nav: Nav = {
    go: (v) => {
      setStack((s) => [...s, v]);
      window.scrollTo({ top: 0 });
    },
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
  };
  const L = useL();

  const top = (k: DealerView['kind']) =>
    `fchip ${view.kind === k || (k === 'list' && view.kind === 'dealer') ? 'active' : ''}`;

  return (
    <main className="container dl">
      <nav className="chips-row dl-subnav" aria-label={L('Dealer screens', 'დილერის ეკრანები')}>
        <button className={top('list')} onClick={() => setStack([{ kind: 'list' }])}>{L('All dealers', 'ყველა დილერი')}</button>
        <button className={top('segments')} onClick={() => setStack([{ kind: 'list' }, { kind: 'segments' }])}>{L('Dealer groups', 'დილერთა ჯგუფები')}</button>
        <button className={top('eval')} onClick={() => setStack([{ kind: 'list' }, { kind: 'eval' }])}>{L('How good are the recommendations?', 'რამდენად კარგია რეკომენდაციები?')}</button>
      </nav>

      {stack.length > 1 && (
        <button className="linkbtn dl-back" onClick={nav.back}>← {L('Back', 'უკან')}</button>
      )}

      {view.kind === 'list' && <DealerListView nav={nav} />}
      {view.kind === 'dealer' && <DealerProfileView id={view.id} nav={nav} />}
      {view.kind === 'unit' && <UnitPageView unit={view.unit} nav={nav} />}
      {view.kind === 'segments' && <SegmentsPage nav={nav} />}
      {view.kind === 'eval' && <EvalPage />}
    </main>
  );
}

const SORTS: { key: string; en: string; ka: string }[] = [
  { key: '-score', en: 'Best score', ka: 'საუკეთესო ქულა' },
  { key: '-last_buy', en: 'Most recent purchase', ka: 'ბოლო შესყიდვა' },
  { key: '-buys_365d', en: 'Most cars this year', ka: 'წლის მოცულობა' },
  { key: '-buys_90d', en: 'Most cars in 90 days', ka: '90 დღის მოცულობა' },
  { key: 'name', en: 'Name A–Z', ka: 'სახელი ა–ჰ' },
];

function DealerListView({ nav }: { nav: Nav }) {
  const L = useL();
  const { lang } = useLang();
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const [status, setStatus] = useState('');
  const [segment, setSegment] = useState('');
  const [manager, setManager] = useState('');
  const [sort, setSort] = useState('-score');
  const [page, setPage] = useState(1);
  const size = 50;

  useEffect(() => {
    const t = setTimeout(() => setSearch(term.trim()), 300);
    return () => clearTimeout(t);
  }, [term]);
  useEffect(() => setPage(1), [search, city, status, segment, manager, sort]);

  const meta = useFetch<DealersMeta>(() => dealersApi.meta(), []);
  const list = useFetch<DealerList>(
    () => dealersApi.list({ search, city, status, segment, manager, sort, page, size }),
    [search, city, status, segment, manager, sort, page],
  );

  const m = meta.data;
  const segName = (s: string | null) => {
    if (!s) return '—';
    const hit = m?.segments?.find((x) => x.segment === s);
    return (lang === 'ka' ? hit?.name_ka : hit?.name_en) || hit?.name_en || s;
  };
  const totalPages = Math.max(1, Math.ceil((list.data?.total ?? 0) / size));
  const anyFilter = !!(search || city || status || segment || manager);

  return (
    <>
      <div className="hero hero-page">
        <h1>{L('Georgian dealers', 'ქართველი დილერები')}</h1>
        <p className="lead">
          {L(
            'Every dealer who buys cars for the Georgian market: what they buy, how fast they sell, and what to offer them next. Internal — for managers only.',
            'ყველა დილერი, ვინც საქართველოს ბაზრისთვის ყიდულობს: რას ყიდულობს, რა სწრაფად ყიდის და რა შევთავაზოთ შემდეგ. შიდა გამოყენებისთვის — მხოლოდ მენეჯერებისთვის.',
          )}
        </p>
        {m?.available && (
          <p className="muted dl-small" style={{ marginTop: 8 }}>
            <Tip tip={L('The profiles, scores and recommendations are recomputed by the nightly job. This is when it last finished.', 'პროფილები, ქულები და რეკომენდაციები ღამის პროცესით ახლდება. ეს არის ბოლო განახლების დრო.')}>
              {L('Updated', 'განახლდა')} {when(m.computed_at)}
            </Tip>
            {' · '}
            {num(m.n_dealers)} {L('dealers', 'დილერი')}
          </p>
        )}
      </div>

      {meta.data && !meta.data.available && (
        <StateBox
          kind="preparing"
          text={L('Dealer profiles are being prepared.', 'დილერების პროფილები მზადდება.')}
          detail={L(
            'The nightly job that builds profiles, scores and recommendations has not produced its results yet. This page fills in by itself once it has.',
            'ღამის პროცესს, რომელიც პროფილებს, ქულებს და რეკომენდაციებს ქმნის, შედეგები ჯერ არ აქვს. გვერდი თავად შეივსება.',
          )}
        />
      )}

      {/* status chips */}
      {m?.available && m.status_counts && (
        <div className="chips-row dl-chips">
          <button className={`fchip ${status === '' ? 'active' : ''}`} onClick={() => setStatus('')}>
            {L('All', 'ყველა')} · {num(Object.values(m.status_counts).reduce((a, b) => a + b, 0))}
          </button>
          {Object.entries(m.status_counts).map(([s, n]) => (
            <button
              key={s}
              className={`fchip ${status === s ? 'active' : ''}`}
              onClick={() => setStatus(status === s ? '' : s)}
              title={STATUS_WORDS[s] ? L(STATUS_WORDS[s][2], STATUS_WORDS[s][3]) : s}
            >
              {STATUS_WORDS[s] ? L(STATUS_WORDS[s][0], STATUS_WORDS[s][1]) : s} · {num(n)}
            </button>
          ))}
        </div>
      )}

      <div className="dl-filters">
        <label className="listsearch dl-search">
          <Search size={17} />
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder={L('Search name, ID (GE1319) or city', 'ძებნა: სახელი, ID (GE1319) ან ქალაქი')}
            aria-label={L('Search dealers', 'დილერის ძებნა')}
          />
        </label>
        <select value={city} onChange={(e) => setCity(e.target.value)} aria-label={L('City', 'ქალაქი')}>
          <option value="">{L('All cities', 'ყველა ქალაქი')}</option>
          {m?.cities?.map((c) => (
            <option key={c.city} value={c.city}>{c.city} ({c.n})</option>
          ))}
        </select>
        <select value={segment} onChange={(e) => setSegment(e.target.value)} aria-label={L('Dealer group', 'ჯგუფი')}>
          <option value="">{L('All dealer groups', 'ყველა ჯგუფი')}</option>
          {m?.segments?.map((s) => (
            <option key={s.segment} value={s.segment}>{segName(s.segment)}</option>
          ))}
        </select>
        <select value={manager} onChange={(e) => setManager(e.target.value)} aria-label={L('Manager', 'მენეჯერი')}>
          <option value="">{L('All managers', 'ყველა მენეჯერი')}</option>
          {m?.managers?.map((x) => (
            <option key={x.manager} value={x.manager}>{x.manager} ({x.n})</option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label={L('Sort', 'დალაგება')}>
          {SORTS.map((s) => (
            <option key={s.key} value={s.key}>{L(s.en, s.ka)}</option>
          ))}
        </select>
      </div>

      {list.loading && !list.data && <StateBox kind="loading" text={L('Loading dealers…', 'იტვირთება…')} />}
      {list.error && <StateBox kind="error" text={L('Could not load the dealer list.', 'სიის ჩატვირთვა ვერ მოხერხდა.')} detail={list.error} />}
      {list.data && !list.data.available && meta.data?.available !== false && (
        <StateBox kind="preparing" text={L('Dealer profiles are being prepared.', 'დილერების პროფილები მზადდება.')} detail={list.data.reason} />
      )}
      {list.data?.available && list.data.items.length === 0 && (
        <StateBox
          kind="empty"
          text={anyFilter ? L('No dealer matches these filters.', 'ფილტრებს არცერთი დილერი არ შეესაბამება.') : L('No dealers yet.', 'დილერები ჯერ არ არის.')}
        />
      )}

      {list.data?.available && list.data.items.length > 0 && (
        <div className={`card dl-tablecard ${list.loading ? 'dl-dim' : ''}`}>
          <table className="dl-table">
            <thead>
              <tr>
                <th>{L('Dealer', 'დილერი')}</th>
                <th className="dl-hide-sm">{L('City', 'ქალაქი')}</th>
                <th>{L('Status', 'სტატუსი')}</th>
                <th className="dl-hide-sm">{L('Group', 'ჯგუფი')}</th>
                <th className="dl-r">
                  <Tip tip={L('An internal 0–100 score: how well this dealer’s cars sell (profit and speed), how steadily they buy, and how they compare with similar dealers. Open a dealer to see why.', 'შიდა ქულა 0–100: რამდენად კარგად იყიდება დილერის მანქანები (მოგება და სისწრაფე), რამდენად სტაბილურად ყიდულობს და როგორ გამოიყურება მსგავს დილერებთან შედარებით.')}>
                    {L('Score', 'ქულა')}
                  </Tip>
                </th>
                <th className="dl-r">
                  <Tip tip={L('Cars bought in the last 90 days / last 365 days.', 'ბოლო 90 / 365 დღეში ნაყიდი მანქანები.')}>{L('Cars 90d / 1y', 'მანქ. 90დ / 1წ')}</Tip>
                </th>
                <th className="dl-r dl-hide-sm">{L('Last purchase', 'ბოლო შესყიდვა')}</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((r) => (
                <tr key={r.dealer_id} onClick={() => nav.go({ kind: 'dealer', id: r.dealer_id })} tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && nav.go({ kind: 'dealer', id: r.dealer_id })}>
                  <td>
                    <div className="dl-name">{r.name || r.dealer_id}</div>
                    <div className="muted mono dl-small">{r.dealer_id}</div>
                  </td>
                  <td className="dl-hide-sm">{r.city || '—'}</td>
                  <td><StatusPill status={r.status} /></td>
                  <td className="dl-hide-sm">{segName(r.segment)}</td>
                  <td className="dl-r">
                    <span className="dl-score" title={r.score_label ?? undefined}>{r.score == null ? '—' : num(r.score)}</span>
                    {r.score_label && <div className="muted dl-small">{r.score_label}</div>}
                  </td>
                  <td className="dl-r mono">{num(r.buys_90d)} / {num(r.buys_365d)}</td>
                  <td className="dl-r dl-hide-sm mono">{day(r.last_buy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list.data?.available && totalPages > 1 && (
        <div className="pager">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← {L('Previous', 'წინა')}</button>
          <span className="muted">{L('Page', 'გვერდი')} {page} / {totalPages} · {num(list.data.total)} {L('dealers', 'დილერი')}</span>
          <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>{L('Next', 'შემდეგი')} →</button>
        </div>
      )}
    </>
  );
}
