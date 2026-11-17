import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { useAuth } from '../../auth';
import { nestGet, HttpError } from '../../kit/http';
import { useLang, useT, useTp } from '../../kit/i18n';
import { buildHash, navigate, useRoute } from '../../kit/route';
import { EmptyState, ErrorState, Field, LoadingState, PageHeader } from '../../kit/ui';
import { useApi } from '../../kit/useApi';
import { streamChat } from './api';
import type { AssistantStatus, Conversation, ConversationItem, StoredMessage } from './api';
import { usdSmall } from './format';
import Markdown from './Markdown';
import './assistant.css';

/* i18n:keys */
/** The refusals the PLATFORM makes (not the engine), by code; the server sends the code and this English (R11: the client writes the Georgian). */
const REFUSAL: Record<string, string> = {
  daily_cap_user: 'You have reached today\'s limit for the assistant. It starts again at midnight, Georgian time. Everything else in the app works as usual.',
  daily_cap_global: 'The assistant has reached today\'s limit for the whole platform. It starts again at midnight, Georgian time. Everything else in the app works as usual.',
  question_cap: 'Answering this would cost more than one question may. Try a narrower question.',
  model_refusal: 'I cannot help with that request.',
  not_found: 'This conversation does not exist or is not yours.',
  engine_failed: 'The answer was interrupted. Ask again.',
  internal_error: 'The assistant failed. Try again.',
};
const REASON: Record<string, string> = {
  no_key: 'The engine key has not been added on the server yet. Everything else in the app works as usual.',
  disabled: 'An administrator has switched the assistant off.',
  knowledge_refused: 'The assistant\'s knowledge failed its safety check and was not loaded. The server log says which file and line.',
  config_invalid: 'A setting of the assistant is not valid. The server log says which one.',
  tables_missing: 'The assistant\'s tables are not set up on this instance yet.',
};
const EXAMPLES_ALL: string[] = [
  'What does "time to sell" mean?',
  'How do I start a full VIN report, and how long is it kept?',
  'Which models are selling unusually more right now?',
  'Which dealers are most likely to buy a Camry [XV50]?',
];
const EXAMPLES_ADMIN: string[] = [
  'How many users do we have, by role?',
  'How much has the assistant cost today?',
];
/** The server sends each tool's English label (backend tools/tools.ts); listed here so the dictionary check knows them. */
export const TOOL_LABELS: string[] = [
  'Find cars', 'Car facts', 'VIN report', 'Resale price', 'Price by description', 'Time to sell', 'Market outlook', 'Market signals',
  'Market catalog', 'myauto.ge listings', 'Dealer matches', 'Glossary', 'Users overview', 'Jobs overview', 'Spend overview', 'Service health',
];
const STATE_WORD: Record<string, string> = {
  running: 'reading',
  done: 'read',
  error: 'no data',
  refused: 'not allowed',
};
/* i18n:end */

interface ToolView { id: string; name: string; label: string; state: 'running' | 'done' | 'error' | 'refused' }

interface ViewMessage {
  key: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'streaming' | 'ok' | 'refused' | 'error' | 'stopped';
  code: string | null;
  tools: ToolView[];
  untraced: string[];
  costUsd?: number;
}

const fromStored = (m: StoredMessage): ViewMessage => ({
  key: m.id,
  role: m.role,
  content: m.content,
  status: (['ok', 'refused', 'error', 'stopped'].includes(m.status) ? m.status : 'ok') as ViewMessage['status'],
  code: m.code,
  tools: (m.tools ?? []).map((x) => ({ id: x.id, name: x.name, label: x.label, state: x.refused ? 'refused' : x.ok ? 'done' : 'error' })),
  untraced: m.untraced ?? [],
  costUsd: m.cost_usd,
});

/**
 * #/assistant and #/assistant/<conversation>: the chat assistant. Every signed-in role; what it can read is the
 * role's own (backend src/assistant). Streams the answer, shows which tools ran, a notice for numbers it could not trace,
 * and (administrators) the cost of each answer and of today. English and Georgian; the Georgian here is a draft ([native]).
 */
export default function AssistantPage() {
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  const { user } = useAuth();
  const route = useRoute();
  const routeId = route.path[1] ?? null;
  const admin = user?.role === 'admin' || user?.role === 'superadmin';

  const [listTick, setListTick] = useState(0);
  const status = useApi((signal) => nestGet<AssistantStatus>('/assistant/status', { signal }), [listTick]);
  const configured = !!status.data?.configured;
  const convs = useApi((signal) => nestGet<{ items: ConversationItem[] }>('/assistant/conversations', { signal }), [listTick], { enabled: configured });

  const [convId, setConvId] = useState<string | null>(routeId);
  const [messages, setMessages] = useState<ViewMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loadingConv, setLoadingConv] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  /** The conversation this page itself just created or extended: do not reload it from the server when the address follows. */
  const ownRef = useRef<string | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  // Open a conversation from the address (#/assistant/<id>); #/assistant alone is a new one.
  useEffect(() => {
    if (!configured) return;
    if (!routeId) {
      if (!sending) { setConvId(null); setMessages([]); }
      return;
    }
    if (routeId === ownRef.current) return;
    const ctrl = new AbortController();
    setLoadingConv(true);
    setProblem(null);
    nestGet<Conversation>(`/assistant/conversations/${encodeURIComponent(routeId)}`, { signal: ctrl.signal })
      .then((c) => { setConvId(c.id); setMessages(c.messages.map(fromStored)); })
      .catch((e: unknown) => {
        if ((e as Error)?.name === 'AbortError') return;
        setProblem(t(REFUSAL.not_found));
        setConvId(null);
        setMessages([]);
      })
      .finally(() => setLoadingConv(false));
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId, configured]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const patchLast = (f: (m: ViewMessage) => ViewMessage) =>
    setMessages((ms) => (ms.length ? [...ms.slice(0, -1), f(ms[ms.length - 1])] : ms));

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message || sending) return;
    setProblem(null);
    setSending(true);
    setDraft('');
    const stamp = Date.now();
    setMessages((ms) => [
      ...ms,
      { key: `u${stamp}`, role: 'user', content: message, status: 'ok', code: null, tools: [], untraced: [] },
      { key: `a${stamp}`, role: 'assistant', content: '', status: 'streaming', code: null, tools: [], untraced: [] },
    ]);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let newId: string | null = null;
    try {
      await streamChat({ message, conversation_id: convId ?? undefined, lang }, (ev) => {
        const d = (ev.data ?? {}) as Record<string, unknown>;
        switch (ev.event) {
          case 'start':
            newId = typeof d.conversation_id === 'string' ? d.conversation_id : null;
            if (newId) { ownRef.current = newId; setConvId(newId); }
            break;
          case 'text':
            patchLast((m) => ({ ...m, content: m.content + String(d.d ?? '') }));
            break;
          case 'reset':
            patchLast((m) => ({ ...m, content: '' }));
            break;
          case 'tool': {
            const tv: ToolView = { id: String(d.id), name: String(d.name), label: String(d.label ?? d.name), state: (d.state as ToolView['state']) ?? 'running' };
            patchLast((m) => {
              const i = m.tools.findIndex((x) => x.id === tv.id);
              const tools = i >= 0 ? m.tools.map((x, j) => (j === i ? tv : x)) : [...m.tools, tv];
              return { ...m, tools };
            });
            break;
          }
          case 'refused':
            patchLast((m) => ({ ...m, code: String(d.code ?? ''), status: 'refused' }));
            break;
          case 'notice':
            if (d.code === 'untraced_numbers') patchLast((m) => ({ ...m, untraced: (d.numbers as string[]) ?? [] }));
            break;
          case 'error':
            patchLast((m) => ({ ...m, code: String(d.code ?? 'internal_error'), status: 'error' }));
            break;
          case 'done':
            patchLast((m) => ({
              ...m,
              key: String(d.message_id ?? m.key),
              status: (['ok', 'refused', 'error', 'stopped'].includes(String(d.status)) ? d.status : 'ok') as ViewMessage['status'],
              code: (d.code as string | null) ?? m.code,
              untraced: (d.untraced as string[]) ?? m.untraced,
              costUsd: typeof d.cost_usd === 'number' ? d.cost_usd : undefined,
            }));
            break;
        }
      }, ctrl.signal);
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') {
        patchLast((m) => ({ ...m, status: 'stopped' }));
      } else {
        const code = e instanceof HttpError ? e.code : undefined;
        setProblem(
          code === 'ai_not_configured' ? t('The assistant is not configured on this instance.')
            : code === 'concurrency_limited' ? t('Your previous question is still being answered.')
              : e instanceof HttpError && e.kind === 'auth' ? t('Your session has ended. Sign in again.')
                : t('The question could not be sent. Try again.'),
        );
        setMessages((ms) => ms.slice(0, -1));
      }
    } finally {
      setSending(false);
      abortRef.current = null;
      if (newId && newId !== routeId) navigate(buildHash(['assistant', newId]), true);
      setListTick((n) => n + 1);
    }
  }, [sending, convId, lang, routeId, t]);

  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(draft); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); }
  };
  const newConversation = () => {
    abortRef.current?.abort();
    ownRef.current = null;
    setConvId(null);
    setMessages([]);
    setProblem(null);
    navigate(buildHash(['assistant']));
  };

  const header = (
    <PageHeader
      title={t('Assistant')}
      sub={t('Ask about cars, prices, the market, dealers and how to use VIN Central. Answers come only from data your role can open.')}
    />
  );

  if (status.loading && !status.data) {
    return <main className="dl-page as-page" id="dl-main">{header}<LoadingState what={t('the assistant')} onRetry={status.retry} /></main>;
  }
  if (status.error && !status.data) {
    return <main className="dl-page as-page" id="dl-main">{header}<ErrorState what={t('the assistant')} error={status.error} onRetry={status.retry} /></main>;
  }
  const st = status.data!;
  if (!st.configured) {
    return (
      <main className="dl-page as-page" id="dl-main">
        {header}
        <EmptyState
          title={t('The assistant is not configured on this instance.')}
          body={admin && st.reason && REASON[st.reason] ? t(REASON[st.reason]) : t('Everything else in the app works as usual.')}
        />
      </main>
    );
  }

  const examples = admin ? [...EXAMPLES_ALL, ...EXAMPLES_ADMIN] : EXAMPLES_ALL;
  const items = convs.data?.items ?? [];
  return (
    <main className="dl-page as-page" id="dl-main">
      {header}
      <div className="as-layout">
        <aside className="as-side" aria-label={t('Your conversations')}>
          <button type="button" className="dl-btn dl-btn--small" onClick={newConversation}>{t('New conversation')}</button>
          <p className="as-side-title">{t('Your conversations')}</p>
          {items.length === 0 ? <p className="as-muted">{t('None yet.')}</p> : (
            <ul className="as-convs">
              {items.map((c) => (
                <li key={c.id}>
                  <a href={buildHash(['assistant', c.id])} className={c.id === convId ? 'on' : undefined} aria-current={c.id === convId ? 'page' : undefined}>
                    {c.title || t('Untitled')}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <p className="as-limit">
            {tp('Today: {used} of {cap} for you', { used: usdSmall(st.limits.user_spent_today_usd), cap: usdSmall(st.limits.user_daily_usd) })}
            {admin && st.limits.platform_daily_usd !== undefined && (
              <><br />{tp('Platform today: {used} of {cap}', { used: usdSmall(st.limits.platform_spent_today_usd ?? 0), cap: usdSmall(st.limits.platform_daily_usd) })}</>
            )}
          </p>
        </aside>

        <section className="as-chat" aria-label={t('Conversation')}>
          <div className="as-thread" ref={threadRef} aria-live="polite" aria-busy={sending}>
            {loadingConv ? <LoadingState what={t('the conversation')} /> : messages.length === 0 ? (
              <div className="as-empty">
                <p className="as-empty-title">{t('Ask a question to start.')}</p>
                <div className="as-examples">
                  {examples.map((x) => (
                    <button key={x} type="button" className="as-example" onClick={() => setDraft(t(x))}>{t(x)}</button>
                  ))}
                </div>
              </div>
            ) : messages.map((m) => <MessageView key={m.key} m={m} admin={admin} />)}
          </div>

          {problem && <p className="as-problem" role="alert">{problem}</p>}

          <form className="as-compose" onSubmit={onSubmit}>
            <Field label={t('Your question')} hint={t('Enter sends; Shift+Enter starts a new line. English or Georgian.')}>
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} rows={3} maxLength={4000} disabled={sending} />
            </Field>
            <div className="as-actions">
              {sending
                ? <button type="button" className="dl-btn dl-btn--ghost" onClick={() => abortRef.current?.abort()}>{t('Stop')}</button>
                : <button type="submit" className="dl-btn" disabled={!draft.trim()}>{t('Send')}</button>}
            </div>
          </form>
          <p className="as-foot">{t('The assistant only reads what your role can open. It cannot buy reports or change anything. Questions, the data it read and its answers are recorded.')}</p>
        </section>
      </div>
    </main>
  );
}

function MessageView({ m, admin }: { m: ViewMessage; admin: boolean }) {
  const t = useT();
  const tp = useTp();
  if (m.role === 'user') {
    return <div className="as-msg as-msg--user"><p className="as-who">{t('You')}</p><p className="as-user-text">{m.content}</p></div>;
  }
  const platformText = m.code && REFUSAL[m.code] && (m.status === 'refused' || m.status === 'error') && (!m.content || m.content === REFUSAL[m.code]);
  return (
    <div className={`as-msg as-msg--assistant as-msg--${m.status}`}>
      <p className="as-who">{t('Assistant')}</p>
      {m.tools.length > 0 && (
        <ul className="as-tools" aria-label={t('What the assistant read')}>
          {m.tools.map((x) => (
            <li key={x.id} className={`as-tool as-tool--${x.state}`}>
              <span className="as-tool-label">{t(x.label)}</span>
              <span className="as-tool-state">{t(STATE_WORD[x.state] ?? x.state)}</span>
            </li>
          ))}
        </ul>
      )}
      {platformText ? <p>{t(REFUSAL[m.code!])}</p>
        : m.content ? <Markdown text={m.content} />
          : m.status === 'streaming' ? <p className="as-muted">{t('Thinking…')}</p>
            : m.status === 'error' ? <p>{t(REFUSAL.internal_error)}</p> : null}
      {m.status === 'stopped' && m.code === 'aborted' && <p className="as-muted">{t('Stopped.')}</p>}
      {m.untraced.length > 0 && (
        <p className="as-notice" role="note">
          {tp('{n} number(s) in this answer could not be matched to the data the assistant read: {list}. Check them before you rely on them.', { n: m.untraced.length, list: m.untraced.join(', ') })}
        </p>
      )}
      {admin && typeof m.costUsd === 'number' && (
        <p className="as-cost">{tp('Cost of this answer: {usd}', { usd: usdSmall(m.costUsd) })}</p>
      )}
    </div>
  );
}
