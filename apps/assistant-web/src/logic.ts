import type { ActionView, AssistantStatus, Role, StoredMessage } from './api';
import { normalizeVin, type SseEvent } from './format';
import { keyOf, type Key } from './i18n';

/**
 * The chat's logic without React, so the unit tests run it in node: the message model and the answer stream, the
 * platform's notes in the reader's language, deep links, suggestions per role, and the lines of a paid card.
 */

/** One step the assistant took (a lookup), as the stream and the stored message describe it. */
export interface UiStep {
  id: string;
  name: string;
  label: string;
  state: 'running' | 'done' | 'error' | 'refused';
  ms?: number;
}

export interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  steps: UiStep[];
  actions: ActionView[];
  status: 'streaming' | 'ok' | 'refused' | 'error' | 'stopped';
  /** Why it is not a plain answer: the platform's code (daily_cap_user, engine_failed, aborted, ...) or a client one (network). */
  code?: string | null;
  untraced?: string[];
  costUsd?: number;
}

/** A stored message as the thread shows it. */
export function fromStored(m: StoredMessage): UiMessage {
  const steps: UiStep[] = (m.tools ?? []).map((r) => ({ id: r.id, name: r.name, label: r.label, state: r.refused ? 'refused' : r.ok ? 'done' : 'error', ms: r.ms }));
  const actions = (m.tools ?? []).map((r) => r.action).filter((a): a is ActionView => !!a);
  const status: UiMessage['status'] = m.status === 'refused' ? 'refused' : m.status === 'error' ? 'error' : m.status === 'stopped' ? 'stopped' : 'ok';
  return { id: m.id, role: m.role, content: m.content, steps, actions, status, code: m.code ?? null, untraced: m.untraced, costUsd: m.cost_usd };
}

/** One event of the answer stream applied to the message being written. Pure, so the tests drive it. */
export function applyEvent(m: UiMessage, ev: SseEvent): UiMessage {
  const d = (ev.data ?? {}) as Record<string, unknown>;
  switch (ev.event) {
    case 'text':
      return { ...m, content: m.content + String(d.d ?? '') };
    case 'reset':
      return { ...m, content: '' };
    case 'tool': {
      const step: UiStep = {
        id: String(d.id ?? ''), name: String(d.name ?? ''), label: String(d.label ?? d.name ?? ''),
        state: d.state === 'done' ? 'done' : d.state === 'refused' ? 'refused' : d.state === 'error' ? 'error' : 'running',
        ms: typeof d.ms === 'number' ? d.ms : undefined,
      };
      const i = m.steps.findIndex((s) => s.id === step.id);
      const steps = i >= 0 ? m.steps.map((s, k) => (k === i ? step : s)) : [...m.steps, step];
      return { ...m, steps };
    }
    case 'action':
      return m.actions.some((a) => a.id === d.id) ? m : { ...m, actions: [...m.actions, d as unknown as ActionView] };
    case 'notice':
      return Array.isArray(d.numbers) ? { ...m, untraced: d.numbers.map(String) } : m;
    case 'refused':
      // the words are this app's (by code), in the reader's language; the server's English sentence is not shown
      return { ...m, content: '', status: 'refused', code: typeof d.code === 'string' ? d.code : 'model_refusal' };
    case 'error':
      // keep what was written so far; the note under it says what happened
      return { ...m, status: 'error', code: typeof d.code === 'string' ? d.code : 'error' };
    case 'done': {
      const st = d.status;
      return {
        ...m,
        id: typeof d.message_id === 'string' ? d.message_id : m.id,
        status: st === 'refused' ? 'refused' : st === 'error' ? 'error' : st === 'stopped' ? 'stopped' : m.status === 'streaming' ? 'ok' : m.status,
        code: typeof d.code === 'string' ? d.code : m.code ?? null,
        untraced: Array.isArray(d.untraced) && d.untraced.length ? d.untraced.map(String) : m.untraced,
        costUsd: typeof d.cost_usd === 'number' ? d.cost_usd : m.costUsd,
      };
    }
    default:
      return m;
  }
}

// ---------------------------------------------------------------- notes

/**
 * The English sentences the platform writes INTO an answer (assistant.orchestrator.ts REFUSAL_TEXT, STOP_NOTE, EMPTY_ANSWER).
 * They are cut from the text and shown as a note in the reader's language, so a Georgian reader never meets them in English.
 */
const PLATFORM_TEXT: ReadonlyArray<[string, string]> = [
  ['daily_cap_user', 'You have reached today\'s limit for the assistant. It starts again at midnight, Georgian time. Everything else in the app works as usual.'],
  ['daily_cap_global', 'The assistant has reached today\'s limit for the whole platform. It starts again at midnight, Georgian time. Everything else in the app works as usual.'],
  ['question_cap', 'Answering this would cost more than one question may. Try a narrower question.'],
  ['model_refusal', 'I cannot help with that request.'],
  ['not_found', 'This conversation does not exist or is not yours.'],
  ['max_steps', 'The assistant stopped after reading as much as one question may. Ask a narrower question for the rest.'],
  ['max_tokens', '(The answer reached its length limit and was cut here.)'],
  ['max_tokens', 'The answer reached its length limit and was cut here.'],
  ['empty', 'The assistant could not put an answer together. Try asking again in other words.'],
];

/** Codes this app has its own words for (note.<code>). */
const NOTE_CODES = new Set([
  'daily_cap_user', 'daily_cap_global', 'question_cap', 'model_refusal', 'not_found', 'max_steps', 'max_tokens', 'engine_failed',
  'internal_error', 'not_configured', 'empty', 'stopped', 'network', 'busy', 'concurrency_limited', 'rate_limited', 'csrf_required',
  'validation_failed', 'forbidden_role', 'error',
]);

function noteOfCode(code: string | null | undefined, status: UiMessage['status']): string | null {
  const c = code ?? '';
  if (c === 'aborted') return 'stopped';
  if (c === 'ai_not_configured') return 'not_configured';
  if (c.startsWith('empty')) return 'empty';
  if (NOTE_CODES.has(c)) return c;
  if (status === 'stopped') return 'stopped';
  if (status === 'refused') return 'model_refusal';
  if (status === 'error') return 'error';
  return null;
}

/** What a message shows: its own text, and the platform's note (a key of the dictionary) under it. */
export function splitNote(m: Pick<UiMessage, 'content' | 'code' | 'status'>): { body: string; note: Key | null } {
  let body = m.content.trim();
  let note: string | null = null;
  for (const [code, sentence] of PLATFORM_TEXT) {
    if (body.endsWith(sentence)) {
      body = body.slice(0, body.length - sentence.length).trim();
      note = code;
      break;
    }
  }
  note = note ?? noteOfCode(m.code, m.status);
  return { body, note: note ? keyOf(`note.${note}`) : null };
}

/** Notes after which asking the same question again can help (a limit, a refusal or a gone chat it cannot). */
const RETRYABLE = new Set(['note.engine_failed', 'note.internal_error', 'note.network', 'note.busy', 'note.concurrency_limited', 'note.rate_limited', 'note.error', 'note.empty', 'note.stopped']);
export function canRetry(note: Key | null): boolean {
  return note !== null && RETRYABLE.has(note);
}

/** The code of a failure before or during the stream (an ApiError's code, a dropped connection), for the note. */
export function failureCode(e: unknown): string {
  const code = (e as { code?: unknown })?.code;
  return typeof code === 'string' && code ? code : 'error';
}

// ---------------------------------------------------------------- deep links

export interface Link {
  /** ?c=<conversation id>: open that conversation. */
  c: string | null;
  /** ?vin=<VIN>: a new chat about that car (the VIN box is filled; nothing is sent by itself). */
  vin: string | null;
}

export function parseLink(search: string): Link {
  const p = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const c = (p.get('c') ?? '').trim();
  const vin = normalizeVin(p.get('vin') ?? '');
  return { c: /^[A-Za-z0-9-]{1,64}$/.test(c) ? c.toLowerCase() : null, vin: vin ? vin : null };
}

/** The address of a state of the chat, under the chat's own path (/chat/). */
export function linkHref(path: string, l: Partial<Link>): string {
  if (l.c) return `${path}?c=${encodeURIComponent(l.c)}`;
  if (l.vin) return `${path}?vin=${encodeURIComponent(l.vin)}`;
  return path;
}

// ---------------------------------------------------------------- suggestions

export const CAR_CHIPS: readonly Key[] = ['car.price', 'car.time', 'car.math', 'car.facts'];

/** The general questions that fit what this person's assistant can read (status.tools); by role when the list is unknown. */
export function suggestions(status: Pick<AssistantStatus, 'tools'> | null, role: Role): { market: Key[]; admin: Key[] } {
  const known = status ? new Set(status.tools.map((x) => x.name)) : null;
  const has = (tool: string, fallback: boolean) => (known ? known.has(tool) : fallback);
  const adminUp = role === 'admin' || role === 'superadmin';
  const market: Key[] = [];
  if (has('market_signals', true) || has('market_outlook', true)) market.push('q.rising');
  if (has('price_by_description', true)) market.push('q.describe');
  if (has('dealer_matches', true)) market.push('q.dealers');
  if (has('calculations_guide', true)) market.push('q.formula');
  const admin: Key[] = [];
  if (has('users_overview', adminUp)) admin.push('q.users');
  if (has('jobs_overview', adminUp)) admin.push('q.jobs');
  if (has('spend_overview', adminUp)) admin.push('q.spend');
  if (has('service_health', role === 'superadmin')) admin.push('q.health');
  return { market, admin };
}

/** Only a superadmin may delete a conversation (the platform's rule for every DELETE); nobody else is offered the button. */
export function canDelete(role: string | null | undefined): boolean {
  return role === 'superadmin';
}

/** Most of today's allowance used (a fifth or less left). */
export function lowBudget(status: AssistantStatus | null): boolean {
  if (!status) return false;
  const { user_daily_usd: day, user_left_today_usd: left } = status.limits;
  return day > 0 && left / day <= 0.2;
}

// ---------------------------------------------------------------- the paid card

export interface PayLine {
  source: string;
  will: string;
  /** Will it pay? */
  charged: boolean;
  /** Its price; null when it pays but this card cannot say how much of the total is its own. */
  usd: number | null;
}

export function payLines(a: ActionView): { lines: PayLine[]; total: number | null; chargeable: boolean } {
  const charged = a.paid.filter((s) => (a.will[s] ?? 'unknown') === 'paid_call');
  const lines = a.paid.map((source): PayLine => {
    const will = a.will[source] ?? 'unknown';
    if (will !== 'paid_call') return { source, will, charged: false, usd: 0 };
    const own = a.prices_usd?.[source];
    const usd = typeof own === 'number' ? own : charged.length === 1 && a.estimate_usd !== null ? a.estimate_usd : null;
    return { source, will, charged: true, usd };
  });
  const sum = lines.every((l) => l.usd !== null) ? lines.reduce((s, l) => s + (l.usd ?? 0), 0) : null;
  return { lines, total: a.estimate_usd ?? sum, chargeable: charged.length > 0 };
}

/** Minutes and seconds left, never negative. */
export function timeLeft(expiresAt: string, now: number): { ms: number; m: number; s: number } {
  const ms = Math.max(0, Date.parse(expiresAt) - now);
  const total = Math.ceil(ms / 1000);
  return { ms, m: Math.floor(total / 60), s: total % 60 };
}

/** Today in the reader's clock. */
export function isToday(iso: string, now = new Date()): boolean {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/**
 * The line the server writes into the conversation when the person confirms a paid card (assistant.service.ts confirmAction).
 * It is written for the engine (it carries the report id); the thread shows it as a short line of its own instead.
 */
export function confirmationLine(content: string): { ok: true; vin: string; reportId: string } | { ok: false } | null {
  const yes = /^Confirmed by the person: a VIN report for ([A-HJ-NPR-Z0-9]{17}) .*\(report_id ([A-Za-z0-9_-]{1,80})\)/.exec(content);
  if (yes) return { ok: true, vin: yes[1], reportId: yes[2] };
  if (/^The person confirmed, but the platform did not start the report/.test(content)) return { ok: false };
  return null;
}
