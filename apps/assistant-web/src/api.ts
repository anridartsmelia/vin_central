import { SseParser, type SseEvent } from './format';

/**
 * The chat app's calls (extended). Same origin as the main app (Nest serves this app under /chat/), so
 * the session cookie, the CSRF header (X-VC-Csrf on every state-changing request) and the roles are the platform's own.
 *
 * A lost session (401 auth_required / session_expired / account_disabled) on any call but the sign-in ones is reported once to
 * the handler the app registers (setSessionLost), which shows the sign-in dialog over the chat; the call still throws.
 * A network failure is thrown as ApiError status 0, code 'network'.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly reason?: string,
    readonly retryAfterS?: number,
  ) {
    super(message);
  }
}

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = (...a) => fetch(...a);
/** Tests swap the network. */
export function setFetch(f: FetchLike): void {
  fetchImpl = f;
}

const SESSION_CODES = new Set(['auth_required', 'session_expired', 'account_disabled']);
let onSessionLost: ((code: string) => void) | null = null;
/** The app's handler for a session that ended while it was in use. */
export function setSessionLost(f: ((code: string) => void) | null): void {
  onSessionLost = f;
}

/** Is this error the end of the session (the sign-in dialog handles it, not the message)? */
export function isSessionError(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 401 && SESSION_CODES.has(e.code);
}

type ErrorBody = { code?: unknown; message?: unknown; params?: { reason?: unknown }; retry_after_s?: unknown };

function toError(status: number, b: ErrorBody): ApiError {
  const code = typeof b.code === 'string' ? b.code : status === 401 ? 'auth_required' : 'error';
  return new ApiError(
    status,
    code,
    typeof b.message === 'string' ? b.message : `HTTP ${status}`,
    typeof b.params?.reason === 'string' ? b.params.reason : undefined,
    typeof b.retry_after_s === 'number' ? b.retry_after_s : undefined,
  );
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(`/api${path}`, { credentials: 'include', ...init });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network', 'VIN Central could not be reached.');
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, o: { session?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-VC-Csrf'] = '1';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await send(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 204) return undefined as T;
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok) {
    const err = toError(res.status, (json ?? {}) as ErrorBody);
    if (o.session !== false && isSessionError(err)) onSessionLost?.(err.code);
    throw err;
  }
  return json as T;
}

export type Role = 'expert' | 'admin' | 'superadmin';

export interface Me {
  id: number;
  email: string;
  role: Role;
  name?: string | null;
}

export interface AssistantStatus {
  configured: boolean;
  reason: string | null;
  role: string;
  tools: { name: string; label: string }[];
  limits: { user_daily_usd: number; user_spent_today_usd: number; user_left_today_usd: number; day_time_zone: string; platform_daily_usd?: number; platform_spent_today_usd?: number; question_usd?: number };
  engine?: { name: string; model: string; effort: string };
}

export interface ConversationItem {
  id: string;
  title: string;
  lang: string;
  created_at: string;
  updated_at: string;
}

export interface ActionView {
  id: string;
  kind: 'report';
  vin: string;
  paid: string[];
  modules: string[];
  estimate_usd: number | null;
  /** What each paid source adds to the estimate (absent on cards stored before it). */
  prices_usd?: Record<string, number>;
  will: Record<string, string>;
  expires_at: string;
  state: 'pending' | 'confirmed' | 'cancelled';
}

export interface ToolRun {
  id: string;
  name: string;
  label: string;
  ok: boolean;
  status: number;
  ms: number;
  refused?: string;
  action?: ActionView;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: string;
  tools: ToolRun[];
  code: string | null;
  untraced: string[];
  created_at: string;
  cost_usd?: number;
}

export interface Conversation extends ConversationItem {
  messages: StoredMessage[];
}

export interface ConfirmResult {
  report_id: string;
  status: string;
  link: string;
  action: ActionView;
}

export const api = {
  /** Who is signed in. Does not raise the session-lost dialog: at boot a 401 just means "show the sign-in page". */
  me: () => call<Me>('GET', '/auth/me', undefined, { session: false }),
  /** The platform's own sign-in (it sets the session cookie). 401 invalid_credentials, 429 login_throttled. */
  login: (email: string, password: string) => call<{ user: Me }>('POST', '/auth/login', { email, password }, { session: false }),
  status: () => call<AssistantStatus>('GET', '/assistant/status'),
  conversations: () => call<{ items: ConversationItem[] }>('GET', '/assistant/conversations'),
  conversation: (id: string) => call<Conversation>('GET', `/assistant/conversations/${encodeURIComponent(id)}`),
  rename: (id: string, title: string) => call<ConversationItem>('PATCH', `/assistant/conversations/${encodeURIComponent(id)}`, { title }),
  deleteConversation: (id: string) => call<void>('DELETE', `/assistant/conversations/${encodeURIComponent(id)}`),
  confirm: (actionId: string, conversationId: string | null) =>
    call<ConfirmResult>('POST', `/assistant/actions/${encodeURIComponent(actionId)}/confirm`, conversationId ? { conversation_id: conversationId } : {}),
  cancel: (actionId: string) => call<{ action: ActionView }>('POST', `/assistant/actions/${encodeURIComponent(actionId)}/cancel`, {}),
};

/** POST /api/assistant/chat and read its event stream; a refusal before the stream opens is thrown as ApiError. */
export async function streamChat(
  body: { message: string; conversation_id?: string; lang: 'en' | 'ka' },
  onEvent: (e: SseEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await send('/assistant/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-VC-Csrf': '1' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    let b: ErrorBody = {};
    try {
      b = (await res.json()) as ErrorBody;
    } catch {
      /* not json */
    }
    const err = toError(res.status, b);
    if (isSessionError(err)) onSessionLost?.(err.code);
    throw err;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const ev of parser.push(dec.decode(value, { stream: true }))) onEvent(ev);
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError' || signal.aborted) throw e;
    throw new ApiError(0, 'network', 'The connection was lost.');
  }
  for (const ev of parser.push(dec.decode() + '\n\n')) onEvent(ev);
}
