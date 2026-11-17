import { useEffect, useState } from 'react';
import './dealers.css';
import { dealersApi, type DealerList, type DealersMeta } from './api';
import { DlHeader, scoreWord, FilterRow, FilterTile, StateBox, StatusPill, Tip, day, num, useDealerTabs, useFetch, useL, useScoreLine, STATUS_WORDS } from './ui';
import { DealerProfileView } from './DealerProfile';
import { EvalPage } from './EvalPage';
import { UnitPageView } from './UnitPage';
import { SegmentsPage } from './SegmentsPage';
import { Search } from '../../legacy/vc/ui/icons';
import { useLang } from '../../legacy/vc/ui/lang';
import { useAuth } from '../../legacy/vc/auth/AuthContext';
import { buildHash, currentRoute, navigate, useRoute } from '../../kit/route';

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

/** The address of each dealer screen (vin-central kept them in a local back stack). */
export function dealerHash(v: DealerView): string {
  switch (v.kind) {
    case 'list': return '#/dealers';
    case 'dealer': return `#/dealers/${encodeURIComponent(v.id)}`;
    case 'unit': return `#/dealers/unit/${encodeURIComponent(v.unit)}`;
    case 'segments': return '#/dealers/segments';
    case 'eval': return '#/dealers/eval';
  }
}

/** #/dealers, #/dealers/<id>, #/dealers/unit/<unit>, #/dealers/segments, #/dealers/eval */
export function viewFromPath(path: readonly string[]): DealerView {
  const [, a, b] = path;
  if (!a) return { kind: 'list' };
  if (a === 'segments') return { kind: 'segments' };
  if (a === 'eval') return { kind: 'eval' };
  if (a === 'unit' && b) return { kind: 'unit', unit: b };
  return { kind: 'dealer', id: a };
}

/**
 * Dealers — internal dealer intelligence for Caucasus Auto managers, Georgia only.
 * Five screens; each is an address (#/dealers/...), so Back, bookmarks and shared links work.
 */
export function DealersPage() {
  const route = useRoute();
  const view = viewFromPath(route.path);
  const nav: Nav = {
    go: (v) => {
      navigate(dealerHash(v));
      window.scrollTo({ top: 0 });
    },
    back: () => {
      if (window.history.length > 1) window.history.back();
      else navigate('#/dealers');
    },
  };
  return (
    <main className="container dl">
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

/**
 * Change some of the list's settings in the address, replacing the entry (a filter is not a history step). Read from
 * the address at call time, so a debounced search never writes back a filter chosen in the meantime.
 */
function patchQuery(patch: Record<string, string | number | null>) {
  const r = currentRoute();
  const q = new URLSearchParams(r.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === '') q.delete(k); else q.set(k, String(v));
  }
  navigate(buildHash(r.path, q), true);
}

function DealerListView({ nav }: { nav: Nav }) {
  const L = useL();
  const { lang } = useLang();
  // D7: staff logins (the manager filter lists them) are for admin and superadmin only.
  const seesStaff = useAuth().atLeast('admin');
  const tabs = useDealerTabs('list');
  const scoreLine = useScoreLine();
  // fefix1: search, filters, sort and page live in the address (#/dealers?q=&city=&status=&group=&manager=&sort=&page=),
  // so opening a dealer and pressing Back returns to the same list. They were component state and reset on Back.
  const route = useRoute();
  const search = route.query.get('q') ?? '';
  const city = route.query.get('city') ?? '';
  const status = route.query.get('status') ?? '';
  const segment = route.query.get('group') ?? '';
  const manager = route.query.get('manager') ?? '';
  const sort = route.query.get('sort') ?? '-score';
  const page = Math.max(1, Number(route.query.get('page')) || 1);
  const setFilter = (k: string, v: string) => patchQuery({ [k]: v, page: null });
  const setPage = (p: number) => patchQuery({ page: p > 1 ? p : null });
  const [term, setTerm] = useState(search);
  const size = 50;

  // The box follows the address (Back, a link); typing goes into the address after a pause.
  useEffect(() => { setTerm(search); }, [search]);
  useEffect(() => {
    const t = setTimeout(() => {
      const v = term.trim();
      if (v !== (currentRoute().query.get('q') ?? '')) patchQuery({ q: v, page: null });
    }, 300);
    return () => clearTimeout(t);
  }, [term]);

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
      <DlHeader
        title={L('Georgian dealers', 'ქართველი დილერები')}
        tabs={tabs}
        sub={L(
          'Who buys cars for the Georgian market, what they buy and what to offer them next. Internal: for managers only.',
          'ვინ ყიდულობს მანქანებს საქართველოს ბაზრისთვის, რას ყიდულობს და რა შევთავაზოთ შემდეგ. შიდა: მხოლოდ მენეჯერებისთვის.', // [native]
        )}
        dataDate={m?.available ? m.computed_at : null}
        source={L('Company purchase records, nightly update', 'კომპანიის შესყიდვების ჩანაწერები, ღამის განახლება')} /* [native] */
      />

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

      {/* status counts: each tile is also the filter for that status */}
      {m?.available && m.status_counts && (
        <FilterRow>
          <FilterTile
            label={L('All dealers', 'ყველა დილერი')}
            value={num(Object.values(m.status_counts).reduce((x, y) => x + y, 0))}
            sub={L('Tap a tile to filter the list', 'შეეხეთ ფილას სიის გასაფილტრად')} /* [native] */
            active={status === ''}
            onClick={() => setFilter('status', '')}
          />
          {Object.entries(m.status_counts).map(([s, n]) => (
            <FilterTile
              key={s}
              label={STATUS_WORDS[s] ? L(STATUS_WORDS[s][0], STATUS_WORDS[s][1]) : s}
              value={num(n)}
              tone={s === 'active' ? 'good' : s === 'slowing' ? 'warn' : s === 'dormant' ? 'bad' : 'neutral'}
              sub={STATUS_WORDS[s] ? L(STATUS_WORDS[s][2], STATUS_WORDS[s][3]) : undefined}
              active={status === s}
              onClick={() => setFilter('status', status === s ? '' : s)}
            />
          ))}
        </FilterRow>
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
        <select value={city} onChange={(e) => setFilter('city', e.target.value)} aria-label={L('City', 'ქალაქი')}>
          <option value="">{L('All cities', 'ყველა ქალაქი')}</option>
          {m?.cities?.map((c) => (
            <option key={c.city} value={c.city}>{c.city} ({c.n})</option>
          ))}
        </select>
        <select value={segment} onChange={(e) => setFilter('group', e.target.value)} aria-label={L('Dealer group', 'ჯგუფი')}>
          <option value="">{L('All dealer groups', 'ყველა ჯგუფი')}</option>
          {m?.segments?.map((s) => (
            <option key={s.segment} value={s.segment}>{segName(s.segment)}</option>
          ))}
        </select>
        {seesStaff && (
          <select value={manager} onChange={(e) => setFilter('manager', e.target.value)} aria-label={L('Manager', 'მენეჯერი')}>
            <option value="">{L('All managers', 'ყველა მენეჯერი')}</option>
            {m?.managers?.map((x) => (
              <option key={x.manager} value={x.manager}>{x.manager} ({x.n})</option>
            ))}
          </select>
        )}
        <select value={sort} onChange={(e) => patchQuery({ sort: e.target.value === '-score' ? null : e.target.value, page: null })} aria-label={L('Sort', 'დალაგება')}>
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
        <p className="dl-scoreline"><b>{L('Score', 'ქულა')}:</b> {scoreLine}</p>
      )}

      {list.data?.available && list.data.items.length > 0 && (
        <div className={`card dl-tablecard ${list.loading ? 'dl-dim' : ''}`}>
          <table className="dl-table dlr-cards">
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
                  <td className="dl-cardtitle">
                    <div className="dl-name">{r.name || r.dealer_id}</div>
                    <div className="muted mono dl-small">{r.dealer_id}</div>
                  </td>
                  <td className="dl-hide-sm" data-label={L('City', 'ქალაქი')}>{r.city || '—'}</td>
                  <td data-label={L('Status', 'სტატუსი')}><StatusPill status={r.status} /></td>
                  <td className="dl-hide-sm" data-label={L('Group', 'ჯგუფი')}>{segName(r.segment)}</td>
                  <td className="dl-r" data-label={L('Score', 'ქულა')}>
                    <span className="dl-score" title={scoreWord(r.score_label, L) || undefined}>{r.score == null ? '—' : num(r.score)}</span>
                    {r.score_label && <div className="muted dl-small">{scoreWord(r.score_label, L)}</div>}
                  </td>
                  <td className="dl-r mono" data-label={L('Cars 90d / 1y', 'მანქ. 90დ / 1წ')}>{num(r.buys_90d)} / {num(r.buys_365d)}</td>
                  <td className="dl-r dl-hide-sm mono" data-label={L('Last purchase', 'ბოლო შესყიდვა')}>{day(r.last_buy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list.data?.available && totalPages > 1 && (
        <div className="pager">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>← {L('Previous', 'წინა')}</button>
          <span className="muted">{L('Page', 'გვერდი')} {page} / {totalPages} · {num(list.data.total)} {L('dealers', 'დილერი')}</span>
          <button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>{L('Next', 'შემდეგი')} →</button>
        </div>
      )}
    </>
  );
}
