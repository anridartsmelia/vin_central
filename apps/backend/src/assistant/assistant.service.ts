import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Role } from '../entities/user.entity';
import { readAssistantConfig, type AssistantConfig } from './assistant.config';
import { AssistantOrchestrator, type AskInput, type AskResult, type NotConfiguredReason } from './assistant.orchestrator';
import type { AssistantStorePort, MessageRow } from './assistant.store';
import { PendingActions, viewOf, type PendingActionView } from './actions';
import { CapLedger } from './caps';
import { reportId } from './tools/tools';
import { ClaudeEngine } from './engine/claude.engine';
import { REASONING_ENGINE, type ReasoningEngine } from './engine/engine';
import { FakeEngine } from './engine/fake.engine';
import { KnowledgeBase } from './knowledge/knowledge';
import { LoopbackPlatformClient, type PlatformClient } from './tools/platform-client';

export const ASSISTANT_STORE = Symbol('ASSISTANT_STORE');
/** Tests replace how a tool reaches the platform; production calls this same server over loopback as the user. */
export const PLATFORM_FACTORY = Symbol('PLATFORM_FACTORY');
export type PlatformFactory = (o: { token: string; rid: string | null; signal: AbortSignal }) => PlatformClient;
/** Tests hand in the knowledge packs; production reads the files shipped next to knowledge.ts. */
export const KNOWLEDGE_BASE = Symbol('KNOWLEDGE_BASE');

const ADMIN_UP: readonly Role[] = ['admin', 'superadmin'];

@Injectable()
export class AssistantService {
  private readonly logger = new Logger('Assistant');
  readonly cfg: AssistantConfig;
  readonly engine: ReasoningEngine;
  readonly knowledge: KnowledgeBase;
  readonly orchestrator: AssistantOrchestrator;
  /** Paid fetches waiting for the person's Confirm click. */
  readonly actions = new PendingActions();
  private readonly caps: CapLedger;
  private readonly configError: string | null;

  constructor(
    config: ConfigService,
    @Inject(ASSISTANT_STORE) private readonly store: AssistantStorePort,
    @Optional() @Inject(REASONING_ENGINE) engine?: ReasoningEngine,
    @Optional() @Inject(PLATFORM_FACTORY) private readonly platformFactory?: PlatformFactory,
    @Optional() @Inject(KNOWLEDGE_BASE) knowledge?: KnowledgeBase,
  ) {
    const get = (k: string) => {
      const v = config.get<string | number | boolean>(k);
      return v === undefined || v === null ? undefined : String(v);
    };
    let cfg: AssistantConfig;
    let configError: string | null = null;
    try {
      cfg = readAssistantConfig(get);
    } catch (e) {
      // A wrong setting switches the ASSISTANT off (status says config_invalid); it never stops the rest of the app.
      configError = (e as Error).message;
      cfg = readAssistantConfig((k) => (k === 'PORT' ? get('PORT') : k === 'VIN_STAGE' ? get('VIN_STAGE') : undefined));
      cfg.enabled = false;
    }
    this.cfg = cfg;
    this.configError = configError;
    this.knowledge = knowledge ?? KnowledgeBase.load();
    this.engine =
      engine ??
      (cfg.engine === 'fake'
        ? FakeEngine.rules()
        : new ClaudeEngine({ apiKey: get('ASSISTANT_ANTHROPIC_API_KEY'), model: cfg.model, effort: cfg.effort, timeoutMs: 120_000 }));
    this.caps = new CapLedger(store, cfg);
    this.orchestrator = new AssistantOrchestrator({
      cfg, engine: this.engine, store, knowledge: this.knowledge, caps: this.caps, configError, actions: this.actions, log: (m) => this.logger.error(m),
    });
    this.announce();
  }

  /** One line at boot: configured or why not. The key itself is never mentioned beyond present / absent. */
  private announce(): void {
    if (this.configError) this.logger.warn(`assistant switched off: invalid setting (${this.configError})`);
    const k = this.knowledge.status();
    for (const r of k.refused) {
      const what = r.findings.length ? r.findings.map((f) => `${f.kind} line ${f.line} ${f.sample}`).join('; ') : 'missing';
      this.logger.error(`assistant knowledge pack REFUSED: ${r.file}: ${what}`);
    }
    const why = this.orchestrator.notConfigured();
    this.logger.log(why ? `assistant not configured (${why})` : `assistant ready (engine ${this.engine.name}, model ${this.engine.model}, effort ${this.cfg.effort})`);
  }

  notConfigured(): NotConfiguredReason | null {
    return this.orchestrator.notConfigured();
  }

  /** Checks the tables before answering (status and chat call it). */
  refresh(): Promise<void> {
    return this.orchestrator.refreshStore();
  }

  begin(userId: number): () => void {
    return this.orchestrator.begin(userId);
  }

  platformFor(token: string, rid: string | null, signal: AbortSignal): PlatformClient {
    if (this.platformFactory) return this.platformFactory({ token, rid, signal });
    return new LoopbackPlatformClient({ base: this.cfg.selfUrl, token, rid: rid ?? '-', timeoutMs: this.cfg.toolTimeoutMs, signal });
  }

  ask(input: AskInput): Promise<AskResult> {
    return this.orchestrator.ask(input);
  }

  async status(user: { id: number; role: Role }) {
    await this.refresh();
    const why = this.notConfigured();
    const admin = ADMIN_UP.includes(user.role);
    const spent = why ? 0 : await this.store.spentToday(user.id, this.cfg.dayTimeZone).catch(() => 0);
    const out: Record<string, unknown> = {
      configured: !why,
      reason: why,
      role: user.role,
      tools: this.orchestrator.tools(user.role).map((t) => ({ name: t.name, label: t.label })),
      limits: {
        user_daily_usd: this.cfg.userDailyCapUsd,
        user_spent_today_usd: round4(spent),
        user_left_today_usd: round4(Math.max(0, this.cfg.userDailyCapUsd - spent)),
        day_time_zone: this.cfg.dayTimeZone,
      },
      history_messages: this.cfg.historyTurns,
    };
    if (admin) {
      const all = why ? 0 : await this.store.spentToday(null, this.cfg.dayTimeZone).catch(() => 0);
      (out.limits as Record<string, unknown>).platform_daily_usd = this.cfg.dailyCapUsd;
      (out.limits as Record<string, unknown>).platform_spent_today_usd = round4(all);
      (out.limits as Record<string, unknown>).question_usd = this.cfg.questionCapUsd;
      out.engine = { name: this.engine.name, model: this.engine.model, effort: this.cfg.effort };
    }
    return out;
  }

  async usage() {
    const rows = await this.store.usageToday(this.cfg.dayTimeZone);
    const total = rows.reduce((s, r) => s + Number(r.cost_usd), 0);
    return {
      day_time_zone: this.cfg.dayTimeZone,
      platform_daily_usd: this.cfg.dailyCapUsd,
      user_daily_usd: this.cfg.userDailyCapUsd,
      spent_today_usd: round4(total),
      users: rows.map((r) => ({ user_id: r.user_id, role: r.user_role, questions: r.questions, tool_calls: r.tool_calls, cost_usd: round4(Number(r.cost_usd)) })),
    };
  }

  /**
   * The person pressed Confirm on a paid-fetch card. Only the same user, in the same conversation, once, before it
   * expires. The report is posted with THEIR session (the platform's spend caps and role checks apply as on the car page); the
   * outcome is audited and written into the conversation, so the next question (and the engine) knows the report id.
   */
  async confirmAction(
    user: { id: number; email: string; role: Role },
    token: string,
    rid: string | null,
    actionId: string,
    conversationId: string | null,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const t = this.actions.take(actionId, user.id, conversationId);
    if (!t.ok) return { status: t.code === 'expired' || t.code === 'used' ? 409 : 404, body: { code: t.code === 'not_yours' ? 'not_found' : t.code, message: ACTION_TEXT[t.code === 'not_yours' ? 'not_found' : t.code] } };
    const a = t.action;
    const client = this.platformFor(token, rid, new AbortController().signal);
    if (!client.post) return { status: 501, body: { code: 'not_available', message: 'Starting reports is not available here.' } };
    const r = await client.post('/reports', a.request as unknown as Record<string, unknown>);
    const id = reportId(r);
    const view: PendingActionView = viewOf(a);
    const ok = !!id;
    await this.store.audit({
      rid, userId: user.id, userEmail: user.email, userRole: user.role, conversationId: a.conversationId, messageId: null, kind: 'tool_call',
      toolName: 'action_confirmed', toolArgs: { action: a.id.slice(0, 8), vin: a.request.vin, paid: a.paid }, toolStatus: r.status, toolMs: r.ms,
      detail: { report_id: id, estimate_usd: view.estimate_usd, will: a.will },
    }).catch(() => undefined);
    const text = ok
      ? `Confirmed by the person: a VIN report for ${a.request.vin} with fresh ${a.paid.join(', ')} was started (report_id ${id}). report_result reads it.`
      : `The person confirmed, but the platform did not start the report (status ${r.status}).`;
    await this.store.addMessage({ conversationId: a.conversationId, userId: user.id, role: 'assistant', content: text, status: ok ? 'ok' : 'error', costUsd: 0, tools: [], meta: { action: { ...view, state: 'confirmed' }, report_id: id } }).catch(() => undefined);
    await this.store.touchConversation(a.conversationId).catch(() => undefined);
    if (!ok) return { status: r.status >= 400 ? r.status : 502, body: { code: 'report_not_started', message: 'The platform did not start the report.', status: r.status, detail: (r.body ?? null) as unknown } };
    return { status: 200, body: { report_id: id, status: (r.body as { status?: unknown } | null)?.status ?? 'queued', link: `#/car/report/${id}`, action: { ...view, state: 'confirmed' } } };
  }

  cancelAction(user: { id: number }, actionId: string): { status: number; body: Record<string, unknown> } {
    const t = this.actions.cancel(actionId, user.id);
    if (!t.ok) return { status: t.code === 'used' ? 409 : 404, body: { code: t.code === 'not_yours' ? 'not_found' : t.code, message: ACTION_TEXT[t.code === 'not_yours' ? 'not_found' : t.code] } };
    return { status: 200, body: { action: viewOf(t.action) } };
  }

  async deleteConversation(user: { id: number }, id: string): Promise<boolean> {
    return this.store.deleteConversation(id, user.id);
  }

  /**
   * The owner renames one of their conversations. 'invalid' for a name that is empty once tidied, null for an
   * unknown id and for somebody else's (404, like reading it). Audited in ops.assistant_audit like a confirm: kind tool_call,
   * tool_name conversation_renamed, the new name as text and the old one in detail.
   */
  async renameConversation(
    user: { id: number; email: string; role: Role },
    rid: string | null,
    id: string,
    title: string,
  ): Promise<'invalid' | null | { id: string; title: string; lang: string; created_at: string; updated_at: string }> {
    const clean = tidyTitle(title);
    if (!clean) return 'invalid';
    const before = await this.store.getConversation(id, user.id);
    if (!before) return null;
    const c = await this.store.renameConversation(id, user.id, clean);
    if (!c) return null;
    await this.store.audit({
      rid, userId: user.id, userEmail: user.email, userRole: user.role, conversationId: c.id, messageId: null, kind: 'tool_call',
      toolName: 'conversation_renamed', toolArgs: { chars: clean.length }, toolStatus: 200, toolMs: 0, text: clean, detail: { from: before.title },
    }).catch((e) => this.logger.error(`assistant audit row not written (conversation_renamed): ${(e as Error)?.message ?? e}`));
    return { id: c.id, title: c.title, lang: c.lang, created_at: c.created_at, updated_at: c.updated_at };
  }

  async conversations(user: { id: number }) {
    const rows = await this.store.listConversations(user.id, 50);
    return { items: rows.map((c) => ({ id: c.id, title: c.title, lang: c.lang, created_at: c.created_at, updated_at: c.updated_at })) };
  }

  /** The owner's conversation with its messages, or null (404 for an unknown id and for somebody else's). */
  async conversation(user: { id: number; role: Role }, id: string) {
    const c = await this.store.getConversation(id, user.id);
    if (!c) return null;
    const admin = ADMIN_UP.includes(user.role);
    const msgs = await this.store.listMessages(c.id, 200);
    return {
      id: c.id,
      title: c.title,
      lang: c.lang,
      created_at: c.created_at,
      updated_at: c.updated_at,
      messages: msgs.map((m: MessageRow) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        status: m.status,
        tools: m.tools,
        code: (m.meta as { code?: unknown })?.code ?? null,
        untraced: (m.meta as { untraced?: unknown })?.untraced ?? [],
        created_at: m.created_at,
        ...(admin ? { cost_usd: round6(Number(m.cost_usd)) } : {}),
      })),
    };
  }
}

const ACTION_TEXT: Record<'not_found' | 'expired' | 'used', string> = {
  not_found: 'This confirmation does not exist or is not yours.',
  expired: 'This confirmation has expired. Ask the assistant again.',
  used: 'This was already confirmed or cancelled.',
};

/** A conversation name as stored: one line, no control characters, at most 200 characters (the column's CHECK). */
export function tidyTitle(title: string): string {
  return String(title ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
