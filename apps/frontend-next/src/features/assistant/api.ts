import { apiUrl } from '../../kit/apiBase';
import { HttpError, classify } from '../../kit/http';
import type { ErrorBody } from '../../kit/http';
import { SseParser } from './format';
import type { SseEvent } from './format';

/** The assistant's routes (backend src/assistant/assistant.controller.ts; route-policy.json assistant.*). */

export type NotConfiguredReason = 'disabled' | 'no_key' | 'knowledge_refused' | 'config_invalid' | 'tables_missing';

export interface AssistantStatus {
  configured: boolean;
  reason: NotConfiguredReason | null;
  role: string;
  tools: { name: string; label: string }[];
  limits: {
    user_daily_usd: number;
    user_spent_today_usd: number;
    user_left_today_usd: number;
    day_time_zone: string;
    platform_daily_usd?: number;
    platform_spent_today_usd?: number;
    question_usd?: number;
  };
  history_messages: number;
}

export interface ConversationItem {
  id: string;
  title: string;
  lang: string;
  created_at: string;
  updated_at: string;
}

export interface ToolRun {
  id: string;
  name: string;
  label: string;
  ok: boolean;
  status: number;
  ms: number;
  refused?: string;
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

export interface ChatBody {
  message: string;
  conversation_id?: string;
  lang: 'en' | 'ka';
}

/**
 * POST /api/assistant/chat and read its event stream. Calls `onEvent` for every event as it arrives. A refusal before the
 * stream opens (503 ai_not_configured, 429 concurrency_limited, 422) is thrown as the kit's HttpError, so the page can say it
 * in words like every other failure. Aborting `signal` stops the answer on the server too.
 */
export async function streamChat(body: ChatBody, onEvent: (e: SseEvent) => void, signal: AbortSignal): Promise<void> {
  const url = apiUrl('/assistant/chat');
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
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
    throw new HttpError(res.status, url, typeof b.message === 'string' ? b.message : undefined, {
      kind: classify(res.status, b.code), code: b.code, rid: b.rid, retryAfterS: b.retry_after_s, params: b.params,
      english: typeof b.message === 'string' ? b.message : undefined,
    });
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const parser = new SseParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const ev of parser.push(dec.decode(value, { stream: true }))) onEvent(ev);
  }
  for (const ev of parser.push(dec.decode() + '\n\n')) onEvent(ev);
}
