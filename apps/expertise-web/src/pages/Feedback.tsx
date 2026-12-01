import { useState } from 'react';
import { api } from '../api';
import { GUARANTEE, KUKLA, errorText, findingLine } from '../ka';
import type { CheckView, WrongItem } from '../types';

interface Item {
  key: string;
  kicker: string | null;
  title: string;
  line: string | null;
  text?: boolean;
}

/** Every item of a finished check a user can mark wrong, in the order the answer shows them. */
export function feedbackItems(view: CheckView): Item[] {
  const a = view.answer;
  if (!a) return [];
  const items: Item[] = [
    { key: 'guarantee', kicker: 'გარანტია', title: GUARANTEE[a.guarantee], line: null },
    { key: 'kukla', kicker: 'კუკლა', title: KUKLA[a.kukla], line: null },
    { key: 'recommendation', kicker: 'რეკომენდაცია', title: a.recommendation, line: null, text: true },
  ];
  view.damage?.findings.forEach((f, i) => items.push({ key: `finding:${i}`, kicker: null, title: f.part, line: findingLine(f) }));
  view.damage?.restorationSigns.forEach((s, i) =>
    items.push({ key: `restoration:${i}`, kicker: 'ძველი შეკეთების კვალი', title: s.location, line: s.sign }),
  );
  return items;
}

/**
 * The feedback, opened only when the user asks for it. One question per item: "is this wrong?". Ticking it opens an
 * optional comment; an item left unticked counts as correct, so sending with nothing ticked says "all correct".
 */
export function Feedback({ view, onCancel, onSent }: { view: CheckView; onCancel: () => void; onSent: (v: CheckView) => void }) {
  const items = feedbackItems(view);
  const [wrong, setWrong] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(view.feedback.wrong.map((w) => [w.key, w.comment ?? ''])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (key: string) =>
    setWrong((w) => {
      const next = { ...w };
      if (key in next) delete next[key];
      else next[key] = '';
      return next;
    });

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const list: WrongItem[] = Object.entries(wrong).map(([key, comment]) => ({ key, comment: comment?.trim() || null }));
      onSent(await api.feedback(view.id, list));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const top = items.slice(0, 3);
  const rest = items.slice(3);
  const card = (it: Item) => {
    const on = it.key in wrong;
    return (
      <div className={`fb-card${on ? ' on' : ''}`} key={it.key} data-item={it.key}>
        <div className="stack-s" style={{ gap: 2 }}>
          {it.kicker && <span className="k">{it.kicker}</span>}
          <span className={`v${it.text ? ' text' : ''}`}>{it.title}</span>
          {it.line && <span className="small">{it.line}</span>}
        </div>
        <label className="fb-toggle">
          <input type="checkbox" checked={on} onChange={() => toggle(it.key)} />
          ეს არასწორია
        </label>
        {on && (
          <textarea
            className="field"
            rows={3}
            aria-label={`რა არის არასწორი: ${it.title}`}
            placeholder="რა არის არასწორი? (არ არის აუცილებელი)"
            value={wrong[it.key] ?? ''}
            onChange={(e) => setWrong((w) => ({ ...w, [it.key]: e.target.value }))}
          />
        )}
      </div>
    );
  };

  return (
    <main className="page" style={{ gap: 32 }}>
      <div className="stack-s" style={{ gap: 8 }}>
        <h1>რა არის არასწორი?</h1>
        <p className="sub">მონიშნეთ მხოლოდ შეცდომები. რაც არ მონიშნეთ, ჩაითვლება სწორად.</p>
        <p className="small">{view.vehicle.title ?? view.vin}</p>
      </div>
      <section aria-label="პასუხი" className="stack" style={{ gap: 12 }}>
        <div className="fb-list stack" style={{ gap: 12 }}>{top.slice(0, 2).map(card)}</div>
        {card(top[2])}
      </section>
      {rest.length > 0 && (
        <section aria-label="დაზიანებები" className="stack" style={{ gap: 12 }}>
          <h2>დაზიანებები ფოტოებიდან</h2>
          <div className="fb-list stack" style={{ gap: 12 }}>{rest.map(card)}</div>
        </section>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="stack-s" style={{ gap: 12 }}>
        <button type="button" className="btn big" disabled={busy} onClick={() => void send()}>
          {busy ? 'იგზავნება…' : 'გაგზავნა'}
        </button>
        <button type="button" className="btn quiet" disabled={busy} onClick={onCancel}>გაუქმება</button>
      </div>
    </main>
  );
}
