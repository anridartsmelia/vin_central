import { Fragment, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import { ApiError, isSessionError } from './api';
import type { ActionView, ConfirmResult } from './api';
import { parseBlocks, usd, usdSmall } from './format';
import type { Inline } from './format';
import { keyOf, t, toolLabel, type Key, type Lang } from './i18n';
import { canRetry, confirmationLine, payLines, splitNote, timeLeft } from './logic';
import type { UiMessage, UiStep } from './logic';
import { CarMark, IconChevron, IconClose, IconExternal, IconRetry, IconSend, IconStop } from './icons';

export type { UiMessage, UiStep } from './logic';

// ---------------------------------------------------------------- markdown

/** An answer in the SAFE Markdown subset of format.ts: text stays text; only the app's own links (#/...) are links. */
export function Markdown({ text, onLink }: { text: string; onLink: (href: string) => void }) {
  return (
    <div className="md">
      {parseBlocks(text).map((b, i) => {
        switch (b.t) {
          case 'p':
            return <p key={i}><Inlines parts={b.v} onLink={onLink} /></p>;
          case 'h':
            return <p key={i} className="md-h"><Inlines parts={b.v} onLink={onLink} /></p>;
          case 'pre':
            return <pre key={i} className="md-pre"><code>{b.v}</code></pre>;
          case 'table':
            return (
              <div key={i} className="md-table" tabIndex={0}>
                <table>
                  <thead>
                    <tr>{b.head.map((h, k) => <th key={k} className={b.right[k] ? 'num' : undefined}><Inlines parts={h} onLink={onLink} /></th>)}</tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j}>{r.map((c, k) => <td key={k} className={b.right[k] ? 'num' : undefined}><Inlines parts={c} onLink={onLink} /></td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default: {
            const items = b.items.map((it, j) => <li key={j}><Inlines parts={it} onLink={onLink} /></li>);
            return b.t === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>;
          }
        }
      })}
    </div>
  );
}

function Inlines({ parts, onLink }: { parts: Inline[]; onLink: (href: string) => void }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.t === 'br') return <br key={i} />;
        if (p.t === 'b') return <strong key={i}>{p.v}</strong>;
        if (p.t === 'code') return <code key={i}>{p.v}</code>;
        if (p.t === 'link') {
          return (
            <a key={i} href={`/${p.href}`} className="applink" onClick={(e) => { e.preventDefault(); onLink(p.href); }}>
              {p.v}
            </a>
          );
        }
        return <Fragment key={i}>{p.v}</Fragment>;
      })}
    </>
  );
}

// ---------------------------------------------------------------- lookups

/** "Resale price" reads "resale price" inside a sentence; "CarFax history" and "VIN report" keep their capitals. */
function inSentence(lang: Lang, s: string): string {
  if (lang !== 'en') return s;
  const first = s.split(' ')[0] ?? '';
  return /^[A-Z][a-z]+$/.test(first) ? s[0].toLowerCase() + s.slice(1) : s;
}

/** While an answer is written: what the assistant is checking right now (the live line). */
export function LiveSteps({ steps, lang }: { steps: UiStep[]; lang: Lang }) {
  const running = steps.filter((s) => s.state === 'running');
  const now = running[running.length - 1];
  const done = steps.filter((s) => s.state !== 'running').length;
  return (
    <p className="live-line">
      <span className="dot live" aria-hidden="true" />
      <span>{now ? t(lang, 'checking', { what: inSentence(lang, toolLabel(lang, now.name, now.label)) }) : t(lang, 'working')}</span>
      {done > 0 && <span className="live-count">{done === 1 ? t(lang, 'checked1') : t(lang, 'checkedN', { n: done })}</span>}
    </p>
  );
}

/** The folded list of lookups (and, under Details, what else is technical about an answer). */
export function Steps({ steps, lang }: { steps: UiStep[]; lang: Lang }) {
  if (!steps.length) return <p className="det-empty">{t(lang, 'noSources')}</p>;
  return (
    <ul className="steps-list">
      {steps.map((s) => (
        <li key={s.id} className={`step ${s.state}`}>
          <span className="dot" aria-hidden="true" />
          <span className="step-label">{toolLabel(lang, s.name, s.label)}</span>
          <span className="step-meta">
            {s.state === 'running' ? t(lang, 'stepRunning') : s.state === 'error' ? t(lang, 'stepError') : s.state === 'refused' ? t(lang, 'stepRefused') : t(lang, 'stepDone')}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function checkedWord(lang: Lang, n: number): string {
  return n === 1 ? t(lang, 'checked1') : t(lang, 'checkedN', { n });
}

// ---------------------------------------------------------------- the paid card

type PayPhase = 'pending' | 'busy' | 'confirmed' | 'cancelled' | 'error';

/** The words of a failed Confirm, by the platform's reason. */
function confirmError(e: unknown): { key: Key; expired?: boolean } {
  if (e instanceof ApiError) {
    if (e.reason === 'action_expired') return { key: 'payExpired', expired: true };
    if (e.reason === 'action_used') return { key: 'payUsed' };
    if (e.reason === 'action_not_found' || e.code === 'not_found') return { key: 'payGone' };
    if (e.reason === 'report_not_started') return { key: 'payNotStarted' };
    if (e.code === 'network') return { key: 'note.network' };
  }
  return { key: 'payFailed' };
}

export function ActionCard(props: {
  action: ActionView;
  lang: Lang;
  /** Tests fix the clock; the page ticks every second. */
  now?: number;
  onConfirm: (a: ActionView) => Promise<ConfirmResult>;
  onCancel: (a: ActionView) => Promise<void>;
  onOpen: (href: string) => void;
  onSummarize: (vin: string) => void;
}) {
  const { action: a, lang } = props;
  const [phase, setPhase] = useState<PayPhase>(a.state === 'pending' ? 'pending' : a.state);
  const [reportId, setReportId] = useState<string | null>(null);
  const [err, setErr] = useState<Key | null>(null);
  const [ended, setEnded] = useState(false);
  const [clock, setClock] = useState(() => props.now ?? Date.now());
  useEffect(() => {
    if (phase !== 'pending' || props.now !== undefined) return;
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [phase, props.now]);
  const left = timeLeft(a.expires_at, props.now ?? clock);
  const expired = ended || (phase === 'pending' && left.ms <= 0);
  const { lines, total, chargeable } = payLines(a);
  const priced = total !== null;
  const open = phase === 'pending' && !expired;

  const confirm = async () => {
    setPhase('busy');
    setErr(null);
    try {
      const r = await props.onConfirm(a);
      setReportId(r.report_id);
      setPhase('confirmed');
    } catch (e) {
      if (isSessionError(e)) {
        // the sign-in dialog takes over; after it the card can be confirmed again
        setPhase('pending');
        return;
      }
      const m = confirmError(e);
      if (m.expired) setEnded(true);
      setErr(m.key);
      setPhase(m.expired ? 'pending' : 'error');
    }
  };
  const cancel = async () => {
    setPhase('busy');
    try {
      await props.onCancel(a);
    } finally {
      setPhase('cancelled');
    }
  };

  const itemName = (s: string) => {
    const k = keyOf(`pay.${s}`);
    return k ? t(lang, k) : s;
  };
  const itemPrice = (l: (typeof lines)[number]) => {
    if (l.charged) return l.usd !== null ? usd(l.usd) : t(lang, 'pay.included');
    const k = keyOf(`pay.${l.will}`);
    return k ? t(lang, k) : t(lang, 'pay.not_configured');
  };
  const time = left.m > 0 ? t(lang, 'minSec', { m: left.m, s: left.s }) : t(lang, 'sec', { s: left.s });

  return (
    <section className={`pay ${phase}${expired ? ' expired' : ''}`} aria-label={t(lang, 'payTitle')}>
      <div className="pay-head">
        <span className="pay-badge" aria-hidden="true">$</span>
        <div>
          <p className="pay-title">{t(lang, 'payTitle')}</p>
          <p className="pay-for">{t(lang, 'payFor', { vin: '' })}<span className="mono">{a.vin}</span></p>
        </div>
      </div>
      <ul className="pay-lines">
        {lines.map((l) => (
          <li key={l.source} className={l.charged ? 'charged' : 'free'}>
            <span className="pay-name">{itemName(l.source)}</span>
            <span className="pay-lead" aria-hidden="true" />
            <span className={l.charged ? 'pay-price mono' : 'pay-price'}>{itemPrice(l)}</span>
          </li>
        ))}
      </ul>
      {chargeable && (
        <p className="pay-total">
          <span>{t(lang, 'payTotal')}</span>
          <span className="mono">{priced ? usd(total) : '—'}</span>
        </p>
      )}
      {open && chargeable && priced && <p className="pay-note">{t(lang, 'payNothingYet', { time })}</p>}
      {open && chargeable && !priced && <p className="pay-note warn">{t(lang, 'payNoPrice')}</p>}
      {open && !chargeable && <p className="pay-note">{t(lang, 'payNothingToPay')}</p>}
      {open && chargeable && priced && (
        <div className="pay-buttons">
          <button type="button" className="btn primary" onClick={confirm}>{t(lang, 'payConfirm', { usd: usd(total) })}</button>
          <button type="button" className="btn ghost" onClick={cancel}>{t(lang, 'payNo')}</button>
        </div>
      )}
      {phase === 'busy' && <p className="pay-note" role="status">{t(lang, 'payWorking')}</p>}
      {expired && <p className="pay-note warn">{t(lang, 'payExpired')}</p>}
      {phase === 'error' && err && <p className="pay-note bad" role="alert">{t(lang, err)}</p>}
      {phase === 'cancelled' && <p className="pay-note">{t(lang, 'payCancelled')}</p>}
      {phase === 'confirmed' && (
        <div className="pay-done">
          <p className="pay-note good" role="status">{t(lang, 'payStarted')}</p>
          {reportId && (
            <div className="pay-buttons">
              <button type="button" className="btn ghost" onClick={() => props.onOpen(`#/car/report/${reportId}`)}>{t(lang, 'openReport')}</button>
              <button type="button" className="btn ghost" onClick={() => props.onSummarize(a.vin)}>{t(lang, 'summarize')}</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- one message

const WARN_NOTES = new Set<Key>(['note.daily_cap_user', 'note.daily_cap_global', 'note.question_cap', 'note.max_steps', 'note.max_tokens', 'note.busy', 'note.concurrency_limited', 'note.rate_limited']);
const QUIET_NOTES = new Set<Key>(['note.model_refusal', 'note.stopped', 'note.empty']);

export function Message(props: {
  m: UiMessage;
  lang: Lang;
  /** Administrators may see what an answer cost, under Details. */
  showCost: boolean;
  /** The newest message of its kind: only it offers Try again (an answer) or Edit (a question). */
  last: boolean;
  busy: boolean;
  onLink: (href: string) => void;
  onConfirm: (a: ActionView) => Promise<ConfirmResult>;
  onCancel: (a: ActionView) => Promise<void>;
  onSummarize: (vin: string) => void;
  onRetry: () => void;
  onEdit: () => void;
}) {
  const { m, lang } = props;
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);

  if (m.role === 'user') {
    return (
      <div className="msg user">
        <p className="sr-only">{t(lang, 'you')}:</p>
        <div className="bubble">{m.content}</div>
        {props.last && !props.busy && (
          <button type="button" className="text-btn edit-btn" title={t(lang, 'editHint')} onClick={props.onEdit}>{t(lang, 'edit')}</button>
        )}
      </div>
    );
  }

  const conf = confirmationLine(m.content);
  if (conf) {
    return (
      <div className="msg system">
        <span className="dot" aria-hidden="true" />
        {conf.ok ? (
          <p>
            {t(lang, 'payStarted')}{' '}
            <button type="button" className="text-btn" onClick={() => props.onLink(`#/car/report/${conf.reportId}`)}>{t(lang, 'openReport')}</button>
          </p>
        ) : (
          <p>{t(lang, 'payNotStarted')}</p>
        )}
      </div>
    );
  }

  const streaming = m.status === 'streaming';
  const { body, note } = splitNote(m);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the clipboard may be refused (plain http); nothing to do */
    }
  };
  const untraced = m.untraced ?? [];
  const cost = props.showCost && typeof m.costUsd === 'number' ? m.costUsd : null;
  const hasDetails = m.steps.length > 0 || untraced.length > 0 || cost !== null;
  const tone = note ? (WARN_NOTES.has(note) ? 'warn' : QUIET_NOTES.has(note) ? 'quiet' : 'bad') : '';
  const detailsId = `det-${m.id}`;

  return (
    <div className={`msg assistant ${m.status}`}>
      <div className="mark" aria-hidden="true"><CarMark size={14} /></div>
      <div className="body">
        <p className="sr-only">{t(lang, 'appName')}:</p>
        {streaming && <LiveSteps steps={m.steps} lang={lang} />}
        {body && <Markdown text={body} onLink={props.onLink} />}
        {m.actions.map((a) => (
          <ActionCard key={a.id} action={a} lang={lang} onConfirm={props.onConfirm} onCancel={props.onCancel} onOpen={props.onLink} onSummarize={props.onSummarize} />
        ))}
        {note && !streaming && (
          <div className={`note-box ${tone}`}>
            <p>{t(lang, note)}</p>
            {props.last && !props.busy && canRetry(note) && (
              <button type="button" className="btn small" onClick={props.onRetry}>
                <IconRetry size={15} /> {note === 'note.stopped' ? t(lang, 'askAgain') : t(lang, 'retry')}
              </button>
            )}
          </div>
        )}
        {!streaming && (body || hasDetails) && (
          <div className="msg-tools">
            {body && <button type="button" className="text-btn" onClick={copy}>{copied ? t(lang, 'copied') : t(lang, 'copy')}</button>}
            {hasDetails && (
              <button type="button" className="text-btn" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)}>
                {m.steps.length ? checkedWord(lang, m.steps.length) : t(lang, 'details')}
                {untraced.length > 0 && <span className="flag" aria-hidden="true" />}
                <IconChevron size={14} open={open} />
              </button>
            )}
          </div>
        )}
        {open && hasDetails && (
          <div className="details" id={detailsId}>
            <p className="det-title">{t(lang, 'sourcesTitle')}</p>
            <Steps steps={m.steps} lang={lang} />
            {untraced.length > 0 && (
              <>
                <p className="det-title">{t(lang, 'untracedTitle')}</p>
                <p className="det-text">{t(lang, 'untracedBody', { list: untraced.join(', ') })}</p>
              </>
            )}
            {cost !== null && <p className="det-cost mono">{t(lang, 'costLine', { usd: usdSmall(cost) })}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- composer

export function Composer(props: {
  lang: Lang;
  busy: boolean;
  disabled?: boolean;
  value: string;
  onChange: (v: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  /** A car the next question is about (the VIN box of a new chat), shown as a chip; null when none. */
  car: string | null;
  onClearCar: () => void;
  inputRef: RefObject<HTMLTextAreaElement>;
}) {
  const { lang } = props;
  useEffect(() => {
    const el = props.inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [props.value, props.inputRef]);
  const send = () => {
    const s = props.value.trim();
    if (!s || props.busy || props.disabled) return;
    props.onSend(s);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };
  return (
    <div className="composer-wrap">
      <div className={`composer${props.disabled ? ' off' : ''}`}>
        {props.car && (
          <p className="car-chip">
            <CarMark size={14} />
            <span>{t(lang, 'carChip', { vin: '' })}<span className="mono">{props.car}</span></span>
            <button type="button" className="chip-x" aria-label={t(lang, 'carChipRemove', { vin: props.car })} onClick={props.onClearCar}><IconClose size={14} /></button>
          </p>
        )}
        <div className="composer-row">
          <textarea
            id="composer-input"
            ref={props.inputRef}
            rows={1}
            value={props.value}
            maxLength={4000}
            placeholder={props.car ? t(lang, 'placeholderCar') : t(lang, 'placeholder')}
            aria-label={t(lang, 'composerLabel')}
            disabled={props.disabled}
            onChange={(e) => props.onChange(e.target.value)}
            onKeyDown={onKey}
          />
          {props.busy ? (
            <button type="button" className="send stop" onClick={props.onStop}>
              <IconStop size={16} /><span>{t(lang, 'stop')}</span>
            </button>
          ) : (
            <button type="button" className="send" aria-label={t(lang, 'send')} disabled={!props.value.trim() || props.disabled} onClick={send}>
              <IconSend size={18} />
            </button>
          )}
        </div>
      </div>
      <p className="disclaimer">{t(lang, 'disclaimer')}</p>
    </div>
  );
}

// ---------------------------------------------------------------- side panel

/** The main app's page next to the chat (the full report, the car page with "Show the math", the Learn page). */
export function SidePanel({ href, lang, onClose }: { href: string; lang: Lang; onClose: () => void }) {
  const src = `/${href.startsWith('#') ? href : `#${href}`}`;
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, [href]);
  return (
    <section className="panel" aria-label={t(lang, 'panelTitle')}>
      <div className="panel-head">
        <a className="text-btn" href={src} target="_blank" rel="noopener">{t(lang, 'openInApp')} <IconExternal size={14} /></a>
        <button type="button" ref={closeRef} className="icon-btn" aria-label={t(lang, 'close')} onClick={onClose}><IconClose /></button>
      </div>
      <iframe title={t(lang, 'panelTitle')} src={src} className="panel-frame" />
    </section>
  );
}
