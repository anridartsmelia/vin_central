import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { GUARANTEE, KUKLA, errorText, whenText } from '../ka';
import { go } from '../router';
import type { HistoryItem } from '../types';

const RUNNING_TEXT: Record<string, string> = {
  collecting: 'მონაცემები გროვდება',
  assessing: 'პასუხი მზადდება',
  photos: 'ფოტოები მოწმდება',
  error: 'ვერ დასრულდა',
};

/** The answer of a search at a glance: guarantee and doll, or what the check is doing. */
export function HistoryTags({ h }: { h: HistoryItem }) {
  return (
    <span className="tags">
      {h.guarantee && (
        <span className={`tag ${h.guarantee === 'yes' ? 'good' : 'bad'}`}>გარანტია: {GUARANTEE[h.guarantee]}</span>
      )}
      {h.kukla && <span className={`tag ${h.kukla === 'no' ? 'good' : 'warn'}`}>კუკლა: {KUKLA[h.kukla]}</span>}
      {h.status === 'error' && h.errorCode === 'not_found' ? (
        <span className="tag muted">მანქანა ვერ მოიძებნა</span>
      ) : (
        h.status !== 'done' && RUNNING_TEXT[h.status] && (
          <span className={`tag ${h.status === 'error' ? 'bad' : 'muted'}`}>{RUNNING_TEXT[h.status]}</span>
        )
      )}
    </span>
  );
}

/** Filter by VIN or by the car's name, as typed. */
export function matches(h: HistoryItem, q: string): boolean {
  const t = q.trim().toUpperCase();
  if (!t) return true;
  return h.vin.includes(t.replace(/\s+/g, '')) || (h.vehicle ?? '').toUpperCase().includes(t);
}

export function History() {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    document.title = 'ძიების ისტორია · ექსპერტიზა';
    api.history(200).then(setItems, (e) => setError(errorText(e)));
  }, []);

  const shown = useMemo(() => (items ?? []).filter((h) => matches(h, q)), [items, q]);

  return (
    <main className="page" style={{ gap: 24 }}>
      <div className="stack-s" style={{ gap: 12 }}>
        <h1>ძიების ისტორია</h1>
        <label className="label" htmlFor="filter">მოძებნეთ VIN კოდით ან მოდელით</label>
        <input id="filter" className="field" type="search" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 420 }} />
      </div>
      {error && <p className="error-box" role="alert">{error}</p>}
      {items === null && !error && <p className="sub" role="status">იტვირთება…</p>}
      {items && items.length === 0 && <p className="sub">ჯერ არცერთი მანქანა არ შეგიმოწმებიათ.</p>}
      {items && items.length > 0 && shown.length === 0 && <p className="sub">ასეთი მანქანა ისტორიაში არ არის.</p>}
      {shown.length > 0 && (
        <section aria-label="შემოწმებული მანქანები" className="list">
          {shown.map((h) => (
            <a key={h.id} className="item" href={`/c/${h.id}`} data-vin={h.vin} onClick={(e) => { e.preventDefault(); go(`/c/${h.id}`); }}>
              <span className="who stack-s" style={{ gap: 4 }}>
                <span className="name">{h.vehicle ?? h.vin}</span>
                <span className="mono small">{h.vin}</span>
                {h.feedbackSent && <span className="small">უკუკავშირი გაგზავნილია</span>}
              </span>
              <HistoryTags h={h} />
              <span className="when">{whenText(h.lastAt)}</span>
            </a>
          ))}
        </section>
      )}
    </main>
  );
}
