import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { Icon, type IconName } from './icons';
import {
  GUARANTEE,
  KUKLA,
  SOURCE,
  SOURCE_ORDER,
  agoText,
  cleanVin,
  errorText,
  kaDateTime,
  reasonText,
  runLine,
  sourceResult,
  thumbLetters,
  vinProblem,
} from './ka';
import { Logo } from './Logo';
import { go, href } from './router';
import type { CheckView, HistoryItem, SourceView } from './types';

// ---------------------------------------------------------------------------------------------- small parts

export function Tag({ tone = '', icon, spin, children }: { tone?: string; icon?: IconName; spin?: boolean; children: ReactNode }) {
  return (
    <span className={`tag ${tone}`}>
      {icon && <Icon name={icon} size={14} spin={spin} />}
      {children}
    </span>
  );
}

/** A photo URL as a CSS background, quotes escaped. */
export const cssUrl = (u: string) => `url("${u.replace(/["\\\n]/g, encodeURIComponent)}")`;

/** A car's picture, or the two letters of its make. */
export function Thumb({ url, title, vin, cls = '' }: { url: string | null; title: string | null; vin: string; cls?: string }) {
  return url ? (
    <span className={`th ph ${cls}`} style={{ backgroundImage: cssUrl(url) }} aria-hidden="true" />
  ) : (
    <span className={`th ${cls}`} aria-hidden="true">{thumbLetters(title, vin)}</span>
  );
}

/** Alert: icon square, title and text, an optional action, on one axis. */
export function Alert(p: { tone: '' | 'ok' | 'warn' | 'bad'; icon: IconName; title: string; aside?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="al" role={p.tone === 'bad' ? 'alert' : undefined}>
      <span className={`sq ${p.tone}`}><Icon name={p.icon} size={18} /></span>
      <div className="al-b">
        <div className="al-t"><b>{p.title}</b>{p.aside && <span className="aside">{p.aside}</span>}</div>
        {p.children}
      </div>
      {p.action && <div className="al-a">{p.action}</div>}
    </div>
  );
}

/** Empty state: icon square, title, text, action. */
export function Empty(p: { icon: IconName; title: string; text?: string; cls?: string; children?: ReactNode }) {
  return (
    <div className={`emp ${p.cls ?? ''}`}>
      <span className="sq"><Icon name={p.icon} size={20} /></span>
      <b>{p.title}</b>
      {p.text && <p>{p.text}</p>}
      {p.children}
    </div>
  );
}

export function Link({ to, cls, children, label }: { to: string; cls?: string; children: ReactNode; label?: string }) {
  return (
    <a className={cls} href={href(to)} aria-label={label} onClick={(e) => { e.preventDefault(); go(to); }}>
      {children}
    </a>
  );
}

// ---------------------------------------------------------------------------------------------- header

export function Header({ narrow, here, onLogout }: { narrow: boolean; here: 'search' | 'history'; onLogout: () => void }) {
  return (
    <header className="a-hd">
      <div className={`${narrow ? 'a-c ' : ''}a-hd-in`}>
        <Link to="/" cls="a-brand" label="ექსპერტიზა">
          <Logo height={narrow ? 16 : 20} />
          <span className="a-pn">ექსპერტიზა</span>
        </Link>
        {narrow ? (
          <nav className="a-nav" aria-label="მენიუ">
            <Link to="/history" cls="a-ib" label="ისტორია"><Icon name="clock" /></Link>
            <button type="button" className="a-ib" aria-label="გასვლა" onClick={onLogout}><Icon name="out" /></button>
          </nav>
        ) : (
          <nav className="a-nav" aria-label="მენიუ">
            <Link to="/history" cls={here === 'history' ? 'on' : ''}><Icon name="clock" size={16} />ისტორია</Link>
            <button type="button" onClick={onLogout}><Icon name="out" size={16} />გასვლა</button>
          </nav>
        )}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------------------------- starting a check

/** Start a check (or open the VIN's existing one) and go to it. */
export function useStart() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async (vin: string) => {
    setBusy(true);
    setError(null);
    try {
      const view = await api.start(vin);
      handOver(view);
      go(`/c/${view.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, start };
}

/** A view handed to the page it navigates to, so the first paint needs no second request. */
const handed = new Map<number, CheckView>();
export const handOver = (v: CheckView) => handed.set(v.id, v);
export const takeHanded = (id: number) => {
  const v = handed.get(id) ?? null;
  handed.delete(id);
  return v;
};

/**
 * The VIN field. Letters and digits only, upper case, 17 at most; it starts the check on its own when 17 valid characters
 * are in (the design's behaviour), on Enter, or on the button.
 *   big   the start page's field (floating label, counter, hint, help)      else the rail's compact field
 */
export function VinField({ big, narrow, initial = '' }: { big?: boolean; narrow?: boolean; initial?: string }) {
  const [vin, setVin] = useState(cleanVin(initial));
  const [touched, setTouched] = useState(false);
  const { busy, error, start } = useStart();
  const auto = useRef<number | null>(null);
  const problem = vinProblem(vin);
  const submit = (v = vin) => {
    setTouched(true);
    if (!v) return;
    if (vinProblem(v)) return;
    void start(v);
  };
  const change = (raw: string) => {
    const v = cleanVin(raw);
    setVin(v);
    setTouched(false);
    if (auto.current) window.clearTimeout(auto.current);
    if (v.length === 17 && !vinProblem(v) && v !== cleanVin(initial)) auto.current = window.setTimeout(() => submit(v), 180);
  };
  useEffect(() => () => { if (auto.current) window.clearTimeout(auto.current); }, []);
  const showErr = touched && !!vin && !!problem;

  if (!big) {
    return (
      <form className="rail-top" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        <label className="f-in lg vin">
          <Icon name="search" size={16} />
          <input className="vin-in" value={vin} maxLength={17} aria-label="VIN კოდი" autoComplete="off" spellCheck={false}
            onChange={(e) => change(e.target.value)} aria-invalid={showErr} />
        </label>
        <button className="a-btn pri md full" type="submit" disabled={busy}>შემოწმება</button>
        {showErr && <div className="a-hint"><span className="er"><Icon name="alert" size={14} />{problem}</span></div>}
        {error && <div className="a-hint"><span className="er"><Icon name="alert" size={14} />{error}</span></div>}
      </form>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      <div className="a-vin">
        <label className={`f-fl${showErr ? ' on err' : vin ? ' on' : ' rest'}`}>
          <Icon name="search" size={20} />
          <span className="fb">
            <span className="fl">VIN კოდი</span>
            <input className="vin-in" value={vin} maxLength={17} aria-label="VIN კოდი" aria-invalid={showErr}
              autoComplete="off" spellCheck={false} onChange={(e) => change(e.target.value)} />
          </span>
          <span className="cnt">{vin.length}/17</span>
        </label>
        <button className={`a-btn pri${narrow ? ' full' : ''}`} type="submit" disabled={busy}>
          {busy ? 'იწყება…' : 'შემოწმება'}
        </button>
      </div>
      <div className="a-hint" aria-live="polite">
        {showErr ? (
          <span className="er"><Icon name="alert" size={14} />{problem}</span>
        ) : error ? (
          <span className="er"><Icon name="alert" size={14} />{error}</span>
        ) : (
          <>
            <span>VIN კოდი · 17 სიმბოლო</span>
            {vin.length === 17 && !problem && <span className="ok"><Icon name="check" size={14} />VIN სწორია</span>}
          </>
        )}
      </div>
      <p className="a-help">მონაცემები თავისით გროვდება და პასუხი თავისით მოდის.</p>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------- lists

export const RUNNING = new Set(['collecting', 'assessing', 'photos']);

/** The answer of a search at a glance: guarantee and doll, or what the check is doing. */
export function VerdictTags({ h }: { h: HistoryItem }) {
  if (RUNNING.has(h.status)) return <Tag tone="sm">მოწმდება</Tag>;
  if (h.status === 'error' && h.errorCode === 'not_found') return <Tag tone="sm" icon="search">მანქანა ვერ მოიძებნა</Tag>;
  if (h.status === 'error') return <Tag tone="bad sm" icon="alert">ვერ დასრულდა</Tag>;
  return (
    <>
      {h.guarantee && <Tag tone={`${h.guarantee === 'yes' ? 'ok' : 'bad'} sm`} icon="shield">გარანტია: {GUARANTEE[h.guarantee]}</Tag>}
      {h.kukla && <Tag tone={`${h.kukla === 'no' ? 'ok' : 'warn'} sm`} icon="layers">კუკლა: {KUKLA[h.kukla]}</Tag>}
    </>
  );
}

/** One search in a list (start page, rail, history on a phone). */
export function Row({ h, on }: { h: HistoryItem; on?: boolean }) {
  const run = RUNNING.has(h.status);
  return (
    <Link to={`/c/${h.id}`} cls={`l-row${on ? ' on' : ''}${run ? ' run' : ''}`}>
      <Thumb url={h.thumb} title={h.vehicle} vin={h.vin} />
      <span className="t1">{h.vehicle ?? h.vin}</span>
      <span className="tm">{run ? <Icon name="load" size={14} spin /> : agoText(h.lastAt)}</span>
      <span className="t2">{h.vin}</span>
      <span className="vd"><VerdictTags h={h} /></span>
    </Link>
  );
}

/** Filter by VIN or by the car's name, as typed. */
export function matches(h: HistoryItem, q: string): boolean {
  const t = q.trim().toUpperCase();
  if (!t) return true;
  return h.vin.includes(t.replace(/\s+/g, '')) || (h.vehicle ?? '').toUpperCase().includes(t);
}

/** The user's recent searches (30), loaded again whenever the key changes; nothing while the key is null (no session). */
export function useRecent(refreshKey: string | null) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  useEffect(() => {
    if (refreshKey === null) return;
    let stop = false;
    api.history({ limit: 30 }).then((r) => { if (!stop) setItems(r); }, () => { if (!stop) setItems([]); });
    return () => { stop = true; };
  }, [refreshKey]);
  return items;
}

/** The workspace rail (computer): the VIN field on a report, and the recent searches with a filter. */
export function Rail({ items, current, withVin, vin }: { items: HistoryItem[] | null; current: number | null; withVin: boolean; vin?: string }) {
  const [q, setQ] = useState('');
  // The open check's VIN in the field, so a changed VIN is a new search and the same one is not.
  const vinNow = vin ?? items?.find((h) => h.id === current)?.vin ?? '';
  const shown = (items ?? []).filter((h) => matches(h, q));
  const empty = items !== null && items.length === 0;
  return (
    <aside className="rail" aria-label="ბოლო შემოწმებები">
      {withVin && <VinField key={vinNow} initial={vinNow} />}
      <div className="rail-hd" style={withVin ? undefined : { borderTop: 0, paddingTop: 16 }}>
        <div className="t">
          <b>ბოლო შემოწმებები</b>
          {!empty && <Link to="/history">ყველა</Link>}
        </div>
        {!empty && (
          <label className="f-in">
            <Icon name="search" size={14} />
            <input placeholder="ძებნა VIN-ით, მარკით ან მოდელით" aria-label="ძებნა VIN-ით, მარკით ან მოდელით" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        )}
      </div>
      <div className="rail-ls">
        {empty ? (
          <Empty icon="inbox" title="ჯერ არცერთი მანქანა არ შეგიმოწმებიათ" text="შემოწმებული მანქანები აქ გამოჩნდება." cls="sm" />
        ) : (
          <div className="l-list">
            {shown.map((h) => <Row key={h.id} h={h} on={h.id === current} />)}
          </div>
        )}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------------------------- sources

/**
 * "რა შევამოწმეთ და როდის": each source's two answers. Found: when. Not found: said plainly (an answer, not a fault).
 * Could not be checked: said, with the reason in place of the source's subtitle.
 */
export function SourcesSection({ view, note }: { view: CheckView; note?: string }) {
  const list: SourceView[] = SOURCE_ORDER.map((k) => view.sources.find((s) => s.key === k) ?? { key: k, state: 'waiting', facts: [], detail: null, at: null });
  return (
    <section className="a-sec" aria-label="რა შევამოწმეთ და როდის">
      <h2 className="a-h2">რა შევამოწმეთ და როდის{note && <small>{note}</small>}</h2>
      <div className="a-card a-sr">
        {list.map((s) => {
          const st = s.state === 'received' ? 'ok' : s.state === 'waiting' ? (view.status === 'collecting' ? 'run' : 'wait') : s.state === 'empty' ? 'no' : 'warn';
          return (
            <div key={s.key} data-source={s.key} data-state={s.state} data-reason={s.state === 'failed' ? s.reason ?? 'other' : undefined}>
              <span className={`ic ${st}`}>
                {st === 'ok' ? <Icon name="check" size={14} /> : st === 'run' ? <Icon name="load" size={16} spin /> : st === 'no' ? <Icon name="x" size={14} /> : st === 'warn' ? <Icon name="alert" size={14} /> : null}
              </span>
              <span className="t">
                <b>{SOURCE[s.key].name}</b>
                <span>{st === 'warn' ? reasonText(s.reason) : SOURCE[s.key].sub}</span>
              </span>
              {st === 'ok' ? (
                <span className="src">{agoText(s.at)}</span>
              ) : st === 'run' ? (
                <Tag tone="sm">მოწმდება</Tag>
              ) : st === 'no' ? (
                <Tag tone="sm">{sourceResult(s)}</Tag>
              ) : st === 'warn' ? (
                <Tag tone="warn sm">{sourceResult(s)}</Tag>
              ) : (
                <span />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * "შემოწმებების ისტორია": every check of this car, newest first: when, who, what each source answered, and whether the
 * AI answer changed. Shown once the car has been checked more than once.
 */
export function RunsSection({ view }: { view: CheckView }) {
  const runs = view.runs ?? [];
  if (runs.length < 2) return null;
  return (
    <section className="a-sec" aria-label="შემოწმებების ისტორია">
      <h2 className="a-h2">შემოწმებების ისტორია<small>{runs.length} შემოწმება</small></h2>
      <div className="a-card a-runs">
        {runs.map((r) => {
          const here = r.id === view.id;
          const body = (
            <>
              <span className="when">
                <b>{kaDateTime(r.at)}</b>
                <span>{r.by}</span>
              </span>
              <span className="srcs">
                {SOURCE_ORDER.map((k) => {
                  const o = r.sources.find((x) => x.key === k);
                  const st = !o ? 'wait' : o.check === 'failed' ? 'warn' : o.car === 'found' ? 'ok' : 'no';
                  const label = !o
                    ? SOURCE[k].name
                    : `${SOURCE[k].name}: ${o.check === 'failed' ? `ვერ შემოწმდა (${reasonText(o.reason)})` : sourceResult({ key: k, state: o.car === 'found' ? 'received' : 'empty' })}`;
                  return (
                    <span key={k} className={`ic ${st}`} title={label} aria-label={label} data-source={k} data-run-state={st}>
                      {st === 'ok' ? <Icon name="check" size={12} /> : st === 'no' ? <Icon name="x" size={12} /> : st === 'warn' ? <Icon name="alert" size={12} /> : null}
                    </span>
                  );
                })}
              </span>
              <span className="ans">
                {runLine(r)}
                {here && <Tag tone="sm">ეს შემოწმება</Tag>}
              </span>
            </>
          );
          return here ? (
            <div key={r.id} className="run here" data-run={r.id}>{body}</div>
          ) : (
            <Link key={r.id} to={`/c/${r.id}`} cls="run" label={`შემოწმება ${kaDateTime(r.at)}`}>{body}</Link>
          );
        })}
      </div>
    </section>
  );
}

/** Grey bars standing in for rows that are not there yet. */
export function SkeletonRows({ n }: { n: number }) {
  return (
    <div className="a-card" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} style={{ display: 'flex', gap: 12, padding: '14px 16px', borderBottom: i < n - 1 ? '1px solid var(--border-subtle)' : 0 }}>
          <span className="sk" style={{ width: 24, height: 24, borderRadius: 4 }} />
          <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span className="sk" style={{ width: `${40 + i * 7}%` }} />
            <span className="sk" style={{ width: `${80 - i * 5}%`, height: 8 }} />
          </span>
        </div>
      ))}
    </div>
  );
}
