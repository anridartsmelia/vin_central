import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, ApiError, isSessionError, setSessionLost, streamChat } from './api';
import type { ActionView, AssistantStatus, ConversationItem, Me } from './api';
import { Composer, Message, SidePanel } from './components';
import { lastVin, plainText, vinState } from './format';
import { t, type Key, type Lang } from './i18n';
import { CAR_CHIPS, applyEvent, failureCode, fromStored, linkHref, lowBudget, parseLink, splitNote, type Link, type UiMessage } from './logic';
import { Sidebar, type ThemeChoice } from './Sidebar';
import { SessionDialog, SignInPage } from './SignIn';
import { Start } from './Start';
import { IconDown, IconMenu, IconPlus } from './icons';

// the tests (and older imports) take these from here
export { applyEvent, fromStored } from './logic';

/**
 * The chat app (reworked): the history on the left (a drawer on a phone), the conversation in the middle,
 * the main app's page (a car, a report) on the right when a link is opened. Same origin and login as the main app.
 *
 * The address is the state, so the main app can link here and Back works:
 *   /chat/?c=<conversation id>   that conversation (a click in the history pushes it; a new chat's first answer replaces it)
 *   /chat/?vin=<VIN>             a new chat about that car: the VIN box is filled and the box below asks about it; nothing is sent
 *   /chat/                       a new chat
 * A session that ends while the chat is open shows a sign-in dialog over it; the chat and the typed text stay.
 */

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): void {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the choice lasts this visit */
    }
  },
};

function initialLang(): Lang {
  const s = store.get('vp.lang');
  if (s === 'en' || s === 'ka') return s;
  return typeof navigator !== 'undefined' && (navigator.language || '').startsWith('ka') ? 'ka' : 'en';
}

/** The main app's setting (vp.theme: auto, light or dark), read and written as it does; auto follows the system. */
function initialTheme(): ThemeChoice {
  const s = store.get('vp.theme');
  return s === 'light' || s === 'dark' || s === 'auto' ? s : 'auto';
}

function applyTheme(c: ThemeChoice): void {
  if (typeof document === 'undefined') return;
  if (c === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', c);
}

let seq = 0;
const localId = () => `local-${++seq}`;

type Auth = 'loading' | 'in' | 'out' | 'blocked' | 'offline';

/** Go to a state of the chat: push (a new place Back returns from) or replace (the same place, now with its id). */
function go(l: Partial<Link>, mode: 'push' | 'replace'): void {
  const href = linkHref(location.pathname, l);
  if (href === location.pathname + location.search) return;
  if (mode === 'push') history.pushState(null, '', href);
  else history.replaceState(null, '', href);
}

export default function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  const [theme, setTheme] = useState<ThemeChoice>(initialTheme);
  const [me, setMe] = useState<Me | null>(null);
  const [auth, setAuth] = useState<Auth>('loading');
  const [lost, setLost] = useState<null | 'expired' | 'disabled'>(null);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [items, setItems] = useState<ConversationItem[]>([]);
  const [listFailed, setListFailed] = useState(false);
  const [convId, setConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [panel, setPanel] = useState<string | null>(null);
  const [sideOpen, setSideOpen] = useState(false);
  const [vin, setVin] = useState('');
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<Key | null>(null);
  const [announce, setAnnounce] = useState('');
  const [showJump, setShowJump] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  const appRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const vinRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLButtonElement | null>(null);
  const sideFirstRef = useRef<HTMLButtonElement | null>(null);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const meRef = useRef<Me | null>(null);
  meRef.current = me;

  // ---- settings shared with the main app (vp.theme, vp.lang): written only when the person changes them here
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const chooseTheme = (c: ThemeChoice) => {
    store.set('vp.theme', c);
    setTheme(c);
  };
  const chooseLang = (l: Lang) => {
    store.set('vp.lang', l);
    setLang(l);
  };

  // ---- the session
  useEffect(() => {
    setSessionLost((code) => setLost(code === 'account_disabled' ? 'disabled' : 'expired'));
    return () => setSessionLost(null);
  }, []);
  useEffect(() => {
    const el = appRef.current;
    if (!el) return;
    if (lost) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }, [lost, auth]);

  const loadList = useCallback(async () => {
    try {
      setItems((await api.conversations()).items);
      setListFailed(false);
    } catch (e) {
      if (!isSessionError(e)) setListFailed(true);
    }
  }, []);
  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api.status());
    } catch {
      /* keep the last answer; the chat itself says when it cannot answer */
    }
  }, []);

  const resetNew = (v: string) => {
    setConvId(null);
    setMessages([]);
    setVin(v);
    setSideOpen(false);
    stick.current = true;
  };

  const openConversation = async (id: string, mode: 'push' | 'none') => {
    if (busyRef.current) abortRef.current?.abort();
    setSideOpen(false);
    setNotice(null);
    if (mode === 'push') go({ c: id }, 'push');
    setOpening(true);
    try {
      const c = await api.conversation(id);
      stick.current = true;
      setConvId(c.id);
      setMessages(c.messages.map(fromStored));
      setVin('');
    } catch (e) {
      // a lost session: the dialog is open and the address keeps the id, so signing in opens it
      if (!isSessionError(e)) {
        const gone = e instanceof ApiError && e.status === 404;
        setNotice(gone ? 'chatNotFound' : 'note.network');
        resetNew('');
        if (gone) go({}, 'replace');
      }
    } finally {
      setOpening(false);
    }
  };

  /** Show what the address says (at start, on Back/Forward, after signing in). */
  const applyLink = async (search: string) => {
    if (busyRef.current) abortRef.current?.abort();
    const l = parseLink(search);
    if (l.c) {
      await openConversation(l.c, 'none');
    } else {
      setNotice(null);
      resetNew(l.vin ?? '');
      if (l.vin) window.setTimeout(() => composerRef.current?.focus(), 0);
    }
  };
  const applyLinkRef = useRef(applyLink);
  applyLinkRef.current = applyLink;

  const boot = useCallback(async () => {
    setAuth('loading');
    try {
      const m = await api.me();
      setMe(m);
      setAuth('in');
      void loadStatus();
      void loadList();
      void applyLinkRef.current(location.search);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuth(e.code === 'account_disabled' ? 'blocked' : 'out');
      else if (e instanceof ApiError && e.status === 403) setAuth('out');
      else setAuth('offline');
    }
  }, [loadList, loadStatus]);
  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    const h = () => void applyLinkRef.current(location.search);
    window.addEventListener('popstate', h);
    return () => window.removeEventListener('popstate', h);
  }, []);

  /** Signed in from the first page. */
  const signedInPage = (m: Me) => {
    setMe(m);
    setAuth('in');
    void loadStatus();
    void loadList();
    void applyLinkRef.current(location.search);
  };
  /** Signed in again from the dialog: carry on; another account starts afresh. */
  const signedInAgain = (m: Me) => {
    const prev = meRef.current;
    setMe(m);
    setLost(null);
    void loadStatus();
    void loadList();
    if (prev && prev.id !== m.id) {
      resetNew('');
      go({}, 'replace');
    } else if (!convId && parseLink(location.search).c) {
      void applyLinkRef.current(location.search);
    }
    window.setTimeout(() => composerRef.current?.focus(), 0);
  };

  // ---- scrolling: follow the answer only while the reader is at the bottom
  const onScroll = () => {
    const el = threadRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    stick.current = near;
    setShowJump(!near);
  };
  useLayoutEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    // a new chat starts at the top (its title and the VIN box); a conversation follows its newest answer
    if (!messages.length) el.scrollTop = 0;
    else if (stick.current) el.scrollTop = el.scrollHeight;
    setShowJump(messages.length > 0 && el.scrollHeight - el.scrollTop - el.clientHeight > 96);
  }, [messages, opening]);
  useEffect(() => {
    const el = threadRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stick.current && el.querySelector('.msg')) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [auth]);
  const toLatest = () => {
    const el = threadRef.current;
    if (!el) return;
    stick.current = true;
    const smooth = typeof matchMedia !== 'undefined' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setShowJump(false);
  };

  // ---- the drawer and the panel close on Escape
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || lost) return;
      if (sideOpen) {
        setSideOpen(false);
        menuRef.current?.focus();
      } else if (panel) setPanel(null);
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [sideOpen, panel, lost]);
  useEffect(() => {
    if (sideOpen) sideFirstRef.current?.focus();
  }, [sideOpen]);
  const closeSide = () => {
    setSideOpen(false);
    menuRef.current?.focus();
  };

  // ---- asking
  const say = (s: string) => {
    setAnnounce('');
    window.setTimeout(() => setAnnounce(s), 60);
  };

  const send = async (text: string) => {
    if (busyRef.current) return;
    const typed = text;
    const typedVin = vin;
    let message = text.trim();
    if (!message) return;
    const v = vinState(vin);
    if (messages.length === 0 && v.valid && !message.toUpperCase().includes(v.value)) message = `${message}\n\nVIN: ${v.value}`;
    const user: UiMessage = { id: localId(), role: 'user', content: message, steps: [], actions: [], status: 'ok' };
    let cur: UiMessage = { id: localId(), role: 'assistant', content: '', steps: [], actions: [], status: 'streaming' };
    const replyId = cur.id;
    stick.current = true;
    setMessages((ms) => [...ms, user, cur]);
    setDraft('');
    setNotice(null);
    busyRef.current = true;
    setBusy(true);
    say(t(lang, 'working'));
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const update = (f: (m: UiMessage) => UiMessage) => {
      const prev = cur.id;
      cur = f(cur);
      const next = cur;
      setMessages((ms) => ms.map((m) => (m.id === prev ? next : m)));
    };
    let conversation: string | null = convId;
    let taken = false;
    try {
      await streamChat({ message, conversation_id: convId ?? undefined, lang }, (ev) => {
        if (ev.event === 'start') {
          const d = (ev.data ?? {}) as { conversation_id?: unknown };
          if (typeof d.conversation_id === 'string') {
            if (!conversation) {
              go({ c: d.conversation_id }, 'replace');
              void loadList();
            }
            conversation = d.conversation_id;
            setConvId(d.conversation_id);
          }
          return;
        }
        update((m) => applyEvent(m, ev));
      }, ctrl.signal);
    } catch (e) {
      if (ctrl.signal.aborted) update((m) => ({ ...m, status: 'stopped', code: 'aborted' }));
      else if (isSessionError(e)) {
        // nothing was asked: the question goes back into the box, and the sign-in dialog is open
        taken = true;
        setMessages((ms) => ms.filter((m) => m.id !== user.id && m.id !== replyId && m.id !== cur.id));
        setDraft(typed);
        setVin(typedVin);
      } else update((m) => ({ ...m, status: 'error', code: failureCode(e) }));
    } finally {
      // a stream that ended without a word (the connection dropped) is an error, not an empty answer
      update((m) => (m.status !== 'streaming' ? m : m.content || m.actions.length ? { ...m, status: 'ok' } : { ...m, status: 'error', code: 'network' }));
      busyRef.current = false;
      setBusy(false);
      abortRef.current = null;
      void loadList();
      void loadStatus();
      if (!taken) {
        const { body, note } = splitNote(cur);
        const words = [body ? plainText(body).slice(0, 600) : '', note ? t(lang, note) : ''].filter(Boolean).join(' ');
        say(words ? `${t(lang, 'answerReady')} ${words}` : '');
      } else say('');
    }
  };

  const newChat = () => {
    if (busyRef.current) abortRef.current?.abort();
    setNotice(null);
    resetNew('');
    go({}, 'push');
    window.setTimeout(() => (typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches ? vinRef.current : null)?.focus(), 0);
  };

  /** Ask the question of a failed answer again (the failed pair leaves the view; the server keeps its record). */
  const retry = (assistantId: string) => {
    const i = messages.findIndex((m) => m.id === assistantId);
    let q = -1;
    for (let k = i - 1; k >= 0; k--) {
      if (messages[k].role === 'user') {
        q = k;
        break;
      }
    }
    if (i < 0 || q < 0) return;
    const text = messages[q].content;
    const gone = new Set([messages[q].id, messages[i].id]);
    setMessages((ms) => ms.filter((m) => !gone.has(m.id)));
    void send(text);
  };
  const edit = (text: string) => {
    setDraft(text);
    window.setTimeout(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  };

  const rename = async (id: string, title: string): Promise<boolean> => {
    try {
      const r = await api.rename(id, title);
      setItems((xs) => xs.map((c) => (c.id === id ? { ...c, title: r.title } : c)));
      return true;
    } catch {
      return false;
    }
  };
  const remove = async (id: string): Promise<boolean> => {
    try {
      await api.deleteConversation(id);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) return false;
    }
    if (id === convId) {
      resetNew('');
      go({}, 'replace');
    }
    await loadList();
    return true;
  };

  const confirm = (a: ActionView) => api.confirm(a.id, convId);
  const cancel = async (a: ActionView) => {
    await api.cancel(a.id).catch(() => undefined);
  };

  // ---- the page
  const current = items.find((c) => c.id === convId);
  const firstQuestion = messages.find((m) => m.role === 'user')?.content.split('\n')[0];
  const title = convId ? current?.title ?? firstQuestion ?? t(lang, 'newChat') : messages.length ? firstQuestion ?? t(lang, 'newChat') : t(lang, 'newChat');
  useEffect(() => {
    document.title = messages.length ? `${title} · VIN Central` : `${t(lang, 'appName')} · VIN Central`;
  }, [title, lang, messages.length]);

  if (auth === 'loading') {
    return (
      <div className="boot" aria-busy="true">
        <span className="sr-only">{t(lang, 'loading')}</span>
      </div>
    );
  }
  if (auth !== 'in') {
    return (
      <SignInPage
        lang={lang}
        mode={auth === 'blocked' ? 'disabled' : auth === 'offline' ? 'offline' : 'out'}
        onLang={() => chooseLang(lang === 'en' ? 'ka' : 'en')}
        onDone={signedInPage}
        onRetry={() => void boot()}
      />
    );
  }

  const role = me?.role ?? 'expert';
  const isAdmin = role === 'admin' || role === 'superadmin';
  const notConfigured = status !== null && !status.configured;
  const v = vinState(vin);
  const car = messages.length === 0 && v.valid ? v.value : null;
  let lastUser = -1;
  let lastAssistant = -1;
  messages.forEach((m, i) => {
    if (m.role === 'user') lastUser = i;
    else lastAssistant = i;
  });
  const tail = messages[messages.length - 1];
  const followVin = !busy && tail && tail.role === 'assistant' && tail.status === 'ok' ? lastVin(messages.map((m) => m.content)) : null;
  const asked = new Set(messages.filter((m) => m.role === 'user').map((m) => m.content.trim()));
  const follow = followVin
    ? CAR_CHIPS.filter((k) => k !== 'car.facts')
        .map((k) => ({ k, q: t(lang, `${k}.q` as Key, { vin: followVin }) }))
        .filter((c) => !asked.has(c.q))
    : [];

  return (
    <>
      <div ref={appRef} className={`app${panel ? ' with-panel' : ''}${sideOpen ? ' side-open' : ''}`}>
        <Sidebar
          lang={lang}
          items={items}
          currentId={convId}
          me={me}
          leftUsd={isAdmin && status ? status.limits.user_left_today_usd : null}
          theme={theme}
          listFailed={listFailed}
          firstRef={sideFirstRef}
          onNew={newChat}
          onPick={(id) => void openConversation(id, id === convId ? 'none' : 'push')}
          onRename={rename}
          onDelete={remove}
          onReload={() => void loadList()}
          onTheme={chooseTheme}
          onClose={closeSide}
        />
        {sideOpen && <button type="button" className="scrim" aria-label={t(lang, 'close')} tabIndex={-1} onClick={closeSide} />}
        <main className="main" aria-busy={busy}>
          <header className="bar">
            <button type="button" ref={menuRef} className="icon-btn menu-btn" aria-label={t(lang, 'menu')} aria-expanded={sideOpen} aria-controls="history" onClick={() => setSideOpen(true)}>
              <IconMenu size={20} />
            </button>
            {messages.length ? <h1 className="bar-title">{title}</h1> : <p className="bar-title">{t(lang, 'newChat')}</p>}
            <div className="bar-tools">
              <div className="seg lang-seg" role="group" aria-label={t(lang, 'language')}>
                <button type="button" lang="en" aria-pressed={lang === 'en'} onClick={() => chooseLang('en')}>EN</button>
                <button type="button" lang="ka" aria-pressed={lang === 'ka'} onClick={() => chooseLang('ka')}>ქა</button>
              </div>
              <button type="button" className="icon-btn new-btn" aria-label={t(lang, 'newChat')} onClick={newChat}><IconPlus size={20} /></button>
            </div>
          </header>
          {notConfigured && <p className="banner">{t(lang, 'notConfigured')}</p>}
          <div className="thread" ref={threadRef} onScroll={onScroll}>
            <div className="column">
              {notice && (
                <p className="notice" role="status">
                  {t(lang, notice)}
                </p>
              )}
              {opening ? (
                <p className="loading">{t(lang, 'loading')}</p>
              ) : messages.length === 0 ? (
                <Start
                  lang={lang}
                  vin={vin}
                  onVin={setVin}
                  status={status}
                  role={role}
                  disabled={notConfigured || busy}
                  onAsk={(q) => void send(q)}
                  onOpenCar={(x) => setPanel(`#/car/vin/${x}`)}
                  vinRef={vinRef}
                />
              ) : (
                messages.map((m, i) => (
                  <Message
                    key={m.id}
                    m={m}
                    lang={lang}
                    showCost={isAdmin}
                    last={m.role === 'user' ? i === lastUser && lastAssistant > i : i === lastAssistant}
                    busy={busy}
                    onLink={(h) => setPanel(h)}
                    onConfirm={confirm}
                    onCancel={cancel}
                    onSummarize={(x) => void send(t(lang, 'summarizeMsg', { vin: x }))}
                    onRetry={() => retry(m.id)}
                    onEdit={() => edit(m.content)}
                  />
                ))
              )}
              {follow.length > 0 && (
                <div className="follow" role="group" aria-label={t(lang, 'followTitle')}>
                  {follow.map((c) => (
                    <button key={c.k} type="button" className="chip" disabled={notConfigured} onClick={() => void send(c.q)}>{t(lang, c.k)}</button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="dock">
            {showJump && (
              <button type="button" className="jump" onClick={toLatest}>
                <IconDown size={16} /> {t(lang, 'jumpLatest')}
              </button>
            )}
            {lowBudget(status) && !notConfigured && <p className="budget">{t(lang, 'lowBudget')}</p>}
            <Composer
              lang={lang}
              busy={busy}
              disabled={notConfigured}
              value={draft}
              onChange={setDraft}
              onSend={(q) => void send(q)}
              onStop={() => abortRef.current?.abort()}
              car={car}
              onClearCar={() => setVin('')}
              inputRef={composerRef}
            />
          </div>
        </main>
        {panel && <SidePanel href={panel} lang={lang} onClose={() => setPanel(null)} />}
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">{announce}</div>
      {lost && <SessionDialog lang={lang} mode={lost} email={me?.email} onDone={signedInAgain} />}
    </>
  );
}
