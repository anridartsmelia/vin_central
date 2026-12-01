import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Empty, Link, Row, Tag, Thumb, RUNNING } from '../components';
import { Icon } from '../icons';
import { GUARANTEE, KUKLA, agoText, errorText } from '../ka';
import { go } from '../router';
import type { HistoryItem } from '../types';

const PAGE = 30;

/** Search history: a table on a computer, a list on a phone; search on the server, then "load more". */
export function History({ narrow }: { narrow: boolean }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const asked = useRef('');

  const load = async (query: string, offset: number) => {
    setBusy(true);
    setError(null);
    try {
      const page = await api.history({ limit: PAGE, offset, q: query || undefined });
      if (asked.current !== query) return;
      setItems((prev) => (offset === 0 ? page : [...(prev ?? []), ...page]));
      setMore(page.length === PAGE);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    document.title = 'ისტორია · ექსპერტიზა';
  }, []);
  useEffect(() => {
    const query = q.trim();
    asked.current = query;
    const t = window.setTimeout(() => void load(query, 0), query ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [q]);

  const query = q.trim();
  const none = items !== null && items.length === 0;
  const filter = (none && !query) ? null : (
    <div className="h-fl">
      <label className={`f-in lg${query ? ' on' : ''}`}>
        <Icon name="search" size={16} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ძებნა VIN-ით, მარკით ან მოდელით" aria-label="ძებნა VIN-ით, მარკით ან მოდელით" />
        {query && <button type="button" className="clr" aria-label="ძებნის გასუფთავება" onClick={() => setQ('')}><Icon name="x" size={14} /></button>}
      </label>
    </div>
  );
  const empty = none ? (
    query ? (
      <Empty icon="search" cls="wide" title={`„${query}“ — ვერაფერი მოიძებნა`} text="სცადეთ VIN-ის ნაწილი, მარკა ან მოდელი.">
        <button type="button" className="a-btn sec md" onClick={() => setQ('')}>ძებნის გასუფთავება</button>
      </Empty>
    ) : (
      <Empty icon="inbox" cls="wide" title="ისტორია ცარიელია" text="შემოწმებული მანქანები აქ გამოჩნდება.">
        <button type="button" className="a-btn sec md" onClick={() => go('/')}>VIN-ის შეყვანა</button>
      </Empty>
    )
  ) : null;
  const moreBtn = more && (
    <button type="button" className={`a-btn sec${narrow ? ' full' : ' md'}`} disabled={busy} onClick={() => void load(query, items?.length ?? 0)}>
      მეტის ჩატვირთვა
    </button>
  );

  if (narrow) {
    return (
      <div className="a-c a-home">
        <div className="h-top"><h1 className="a-h1">ისტორია</h1></div>
        {filter}
        {error && <div style={{ marginTop: 16 }}><Empty icon="alert" title={error} cls="sm" /></div>}
        {empty ? <div style={{ marginTop: 16 }}>{empty}</div> : (
          <>
            <div className="l-list" style={{ marginTop: 12 }}>{(items ?? []).map((h) => <Row key={h.id} h={h} />)}</div>
            {moreBtn && <div style={{ padding: '16px 0' }}>{moreBtn}</div>}
          </>
        )}
      </div>
    );
  }

  const cell = (h: HistoryItem, k: 'g' | 'k') => {
    if (RUNNING.has(h.status)) return k === 'g' ? <Tag tone="sm" icon="load" spin>მოწმდება</Tag> : <span className="dash">—</span>;
    if (h.status === 'error') return k === 'g' ? <Tag tone="bad sm" icon="alert">ვერ დასრულდა</Tag> : <span className="dash">—</span>;
    if (k === 'g') return h.guarantee ? <Tag tone={`${h.guarantee === 'yes' ? 'ok' : 'bad'} sm`} icon="shield">{GUARANTEE[h.guarantee]}</Tag> : <span className="dash">—</span>;
    return h.kukla ? <Tag tone={`${h.kukla === 'no' ? 'ok' : 'warn'} sm`} icon="layers">{KUKLA[h.kukla]}</Tag> : <span className="dash">—</span>;
  };
  return (
    <div className="a-c a-home" style={{ paddingTop: 40 }}>
      <div style={{ maxWidth: 1200, marginInline: 'auto' }}>
        <div className="h-top"><h1 className="a-h1">ისტორია</h1></div>
        {filter}
        {error && <div style={{ marginTop: 16 }}><Empty icon="alert" title={error} cls="sm" /></div>}
        {empty ? <div style={{ marginTop: 16 }}>{empty}</div> : items === null ? null : (
          <>
            <div className="a-card h-tb" role="table" aria-label="შემოწმებული მანქანები">
              <div className="h-tr hd" role="row">
                <span role="columnheader">მანქანა</span><span role="columnheader">VIN კოდი</span><span role="columnheader">გარანტია</span>
                <span role="columnheader">კუკლა</span><span role="columnheader">თარიღი</span><span />
              </div>
              {items.map((h) => (
                <Link key={h.id} to={`/c/${h.id}`} cls="h-tr">
                  <span className="car" data-vin={h.vin}><Thumb url={h.thumb} title={h.vehicle} vin={h.vin} /><b>{h.vehicle ?? h.vin}</b></span>
                  <span className="vin">{h.vin}</span>
                  <span>{cell(h, 'g')}</span>
                  <span>{cell(h, 'k')}</span>
                  <span className="dt">{agoText(h.lastAt) || <span className="dash">—</span>}</span>
                  <Icon name="right" size={20} />
                </Link>
              ))}
            </div>
            <div className="h-pg">
              <span>1–{items.length}</span>
              {moreBtn}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
