import type { Role } from '../entities/user.entity';
import type { PendingActions, PendingActionView } from './actions';
import type { AssistantConfig } from './assistant.config';
import type { AssistantStorePort, AuditEntry } from './assistant.store';
import { CapLedger, type CapCode } from './caps';
import type { EngineToolDef, EngineToolResult, EngineTurn, ReasoningEngine } from './engine/engine';
import { KnowledgeBase } from './knowledge/knowledge';
import { untracedNumbers } from './provenance';
import { redactDeep, StreamRedactor } from './security/scanner';
import type { PlatformClient } from './tools/platform-client';
import { shapeForEngine } from './tools/shape';
import { toolByName, toolsForRole, type ToolOutcome, type ToolSpec } from './tools/tools';
import { validateInput } from './tools/validate';

/**
 * One question, end to end. Plain class (no Nest), so the unit tests and the eval runner drive it with a fake engine,
 * a stub platform and the in-memory store.
 *
 *   preflight    configured? (key, enabled, settings valid, knowledge packs passed the scanner) and one question per user at a time
 *   ask          store the question, check the caps, then up to maxSteps model calls; between them the tools the engine asked
 *                for run (only the role's tools, inputs validated, results shaped and redacted, every call audited with its
 *                arguments); the answer streams through the redactor; numbers are traced; everything is stored and audited.
 *
 * Events (the controller writes them as server-sent events):
 *   start {conversation_id, question_id}  text {d}  tool {id, name, label, args, state, status?, ms?}  reset {}
 *   notice {code, numbers?}  refused {code, message}  error {code, message}  done {message_id, status, tools, untraced, cost_usd?, usage?}
 * action {id, kind, vin, paid, modules, estimate_usd, will, expires_at, state} (a paid fetch waiting for Confirm)
 */

export type Emit = (event: string, data: Record<string, unknown>) => void;

export interface AskUser {
  id: number;
  email: string;
  role: Role;
}

export interface AskInput {
  user: AskUser;
  rid: string | null;
  message: string;
  conversationId?: string | null;
  lang: 'en' | 'ka';
  platform: PlatformClient;
  signal: AbortSignal;
  emit: Emit;
  /**
   * EVAL ONLY (src/assistant/eval): a tool's result given by the eval case instead of calling the platform, to plant
   * prompt-injection text in tool results. The result is shaped and redacted exactly like a real one. Never set by the controller.
   */
  fixtures?: Record<string, unknown>;
}

export interface AskResult {
  status: 'ok' | 'refused' | 'error' | 'stopped';
  conversationId: string | null;
  messageId: string | null;
  answer: string;
  costUsd: number;
  tools: ToolRunSummary[];
  untraced: string[];
  code?: string;
}

export interface ToolRunSummary {
  id: string;
  name: string;
  label: string;
  ok: boolean;
  status: number;
  ms: number;
  refused?: 'not_in_role' | 'invalid_input' | 'unknown_tool';
  /** The paid action this tool proposed (the chat shows it as a card; stored with the message). */
  action?: PendingActionView;
}

export type NotConfiguredReason = 'disabled' | 'no_key' | 'knowledge_refused' | 'config_invalid' | 'tables_missing';

export class AssistantError extends Error {
  constructor(readonly code: 'not_configured' | 'busy_user' | 'busy', readonly reason?: NotConfiguredReason) {
    super(code);
  }
}

/** The English sentences of the refusals the platform (not the engine) makes. The chat page writes them from the code. */
export const REFUSAL_TEXT: Record<CapCode | 'model_refusal' | 'not_found', string> = {
  daily_cap_user: 'You have reached today\'s limit for the assistant. It starts again at midnight, Georgian time. Everything else in the app works as usual.',
  daily_cap_global: 'The assistant has reached today\'s limit for the whole platform. It starts again at midnight, Georgian time. Everything else in the app works as usual.',
  question_cap: 'Answering this would cost more than one question may. Try a narrower question.',
  model_refusal: 'I cannot help with that request.',
  not_found: 'This conversation does not exist or is not yours.',
};

const EMPTY_ANSWER = 'The assistant could not put an answer together. Try asking again in other words.';

const STOP_NOTE = {
  steps: 'The assistant stopped after reading as much as one question may. Ask a narrower question for the rest.',
  length: 'The answer reached its length limit and was cut here.',
  interrupted: 'The answer was interrupted. Ask again.',
};

export interface OrchestratorDeps {
  cfg: AssistantConfig;
  engine: ReasoningEngine;
  store: AssistantStorePort;
  knowledge: KnowledgeBase;
  caps: CapLedger;
  /** Settings that failed validation (the assistant then reports config_invalid). */
  configError?: string | null;
  /** Where paid actions wait for the person's confirm. Absent: a paid fetch is refused. */
  actions?: PendingActions;
  log?: (msg: string) => void;
}

const ADMIN_UP: readonly Role[] = ['admin', 'superadmin'];

export class AssistantOrchestrator {
  private readonly inFlight = new Set<number>();
  /** null: not checked yet. A missing table is re-checked at most once a minute (a migration may land meanwhile). */
  private storeReady: boolean | null = null;
  private storeCheckedAt = 0;

  constructor(private readonly d: OrchestratorDeps) {}

  /** Look at the tables (once when present; again after a minute when they were missing). */
  async refreshStore(): Promise<void> {
    if (this.storeReady === true) return;
    if (this.storeReady === false && Date.now() - this.storeCheckedAt < 60_000) return;
    this.storeCheckedAt = Date.now();
    this.storeReady = await this.d.store.ready().catch(() => false);
  }

  /** Why the assistant cannot answer at all, or null. Never says anything about the key except whether there is one. */
  notConfigured(): NotConfiguredReason | null {
    if (this.d.configError) return 'config_invalid';
    if (!this.d.cfg.enabled) return 'disabled';
    if (!this.d.knowledge.status().ok) return 'knowledge_refused';
    if (!this.d.engine.configured()) return 'no_key';
    if (this.storeReady === false) return 'tables_missing';
    return null;
  }

  tools(role: Role): ToolSpec[] {
    return toolsForRole(role);
  }

  /** Reserve this user's single question slot. Throws AssistantError. Call the returned function when done. */
  begin(userId: number): () => void {
    const why = this.notConfigured();
    if (why) throw new AssistantError('not_configured', why);
    if (this.inFlight.has(userId)) throw new AssistantError('busy_user');
    if (this.inFlight.size >= this.d.cfg.maxConcurrent) throw new AssistantError('busy');
    this.inFlight.add(userId);
    let done = false;
    return () => {
      if (!done) this.inFlight.delete(userId);
      done = true;
    };
  }

  async ask(a: AskInput): Promise<AskResult> {
    const { cfg, store, engine } = this.d;
    const admin = ADMIN_UP.includes(a.user.role);
    const base = { rid: a.rid, userId: a.user.id, userEmail: a.user.email, userRole: a.user.role };
    const audit = async (e: Omit<AuditEntry, 'rid' | 'userId' | 'userEmail' | 'userRole'>) => {
      try {
        await store.audit({ ...base, ...e });
      } catch (err) {
        this.d.log?.(`assistant audit row not written (${e.kind}): ${(err as Error).message}`);
        throw err;
      }
    };
    const message = a.message.trim().slice(0, cfg.maxQuestionChars);

    // ---- the conversation
    let conv = a.conversationId ? await store.getConversation(a.conversationId, a.user.id) : null;
    if (a.conversationId && !conv) {
      a.emit('error', { code: 'not_found', message: REFUSAL_TEXT.not_found });
      return { status: 'error', conversationId: null, messageId: null, answer: '', costUsd: 0, tools: [], untraced: [], code: 'not_found' };
    }
    const isNew = !conv;
    if (!conv) conv = await store.createConversation({ userId: a.user.id, userRole: a.user.role, title: titleOf(message), lang: a.lang });
    const earlier = isNew ? [] : await store.listMessages(conv.id, cfg.historyTurns);
    const history: EngineTurn[] = earlier.filter((m) => m.status === 'ok' || m.role === 'user').map((m) => ({ role: m.role, text: m.content }));
    const questionId = await store.addMessage({ conversationId: conv.id, userId: a.user.id, role: 'user', content: message });
    await audit({ conversationId: conv.id, messageId: questionId, kind: 'question', text: message, detail: { lang: a.lang, new_conversation: isNew, history_messages: history.length } });
    a.emit('start', { conversation_id: conv.id, question_id: questionId });

    const finish = async (r: Omit<AskResult, 'conversationId' | 'messageId'>, meta: Record<string, unknown> = {}): Promise<AskResult> => {
      const messageId = await store.addMessage({
        conversationId: conv!.id, userId: a.user.id, role: 'assistant', content: r.answer, status: r.status, costUsd: r.costUsd,
        tools: r.tools, meta: { ...meta, code: r.code ?? null, untraced: r.untraced },
      });
      await audit({
        conversationId: conv!.id, messageId, kind: r.status === 'refused' ? 'refused' : r.status === 'error' ? 'error' : 'answer', text: r.answer,
        engine: engine.name, model: engine.model, detail: { status: r.status, code: r.code ?? null, untraced: r.untraced, cost_total_usd: r.costUsd, tools: r.tools.length, ...meta },
      });
      await store.touchConversation(conv!.id);
      const done: Record<string, unknown> = { message_id: messageId, status: r.status, tools: r.tools, untraced: r.untraced, code: r.code ?? null };
      if (admin) {
        done.cost_usd = round6(r.costUsd);
        done.usage = meta.usage ?? null;
      }
      a.emit('done', done);
      return { ...r, conversationId: conv!.id, messageId };
    };

    const refuse = async (code: CapCode | 'model_refusal'): Promise<AskResult> => {
      a.emit('refused', { code, message: REFUSAL_TEXT[code] });
      return finish({ status: 'refused', answer: REFUSAL_TEXT[code], costUsd: 0, tools: [], untraced: [], code });
    };

    // ---- the caps, before anything is sent anywhere
    const pre = await this.d.caps.precheck(a.user.id);
    if (pre) return refuse(pre);

    const specs = toolsForRole(a.user.role);
    const system = this.d.knowledge.system(a.user.role, specs);
    if (system === null) {
      a.emit('error', { code: 'not_configured', message: 'The assistant is not configured on this instance.' });
      return finish({ status: 'error', answer: '', costUsd: 0, tools: [], untraced: [], code: 'not_configured' });
    }
    const defs: EngineToolDef[] = specs.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as unknown as Record<string, unknown> }));
    const session = engine.start({ system, tools: defs, history, question: message, maxTokens: cfg.maxTokens });

    const redactor = new StreamRedactor();
    let answer = '';
    const emitText = (s: string) => {
      if (!s) return;
      answer += s;
      a.emit('text', { d: s });
    };
    let cost = 0;
    let status: AskResult['status'] = 'ok';
    let code: string | undefined;
    const tools: ToolRunSummary[] = [];
    const sources: string[] = [message, ...history.map((h) => h.text)];
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, steps: 0, fallback: false, model: engine.model };
    let lastStop = '';

    for (let step = 0; step < cfg.maxSteps; step++) {
      const worst = session.worstCaseNextStepUsd();
      const r = await this.d.caps.reserve(a.user.id, worst, cost);
      if ('cap' in r) {
        if (step === 0) return refuse(r.cap);
        emitText(redactor.flush());
        emitText(`\n\n${REFUSAL_TEXT[r.cap]}`);
        status = 'stopped';
        code = r.cap;
        break;
      }
      let res;
      try {
        res = await session.step((delta) => emitText(redactor.push(delta)), a.signal);
      } catch (err) {
        this.d.caps.release(r.id);
        const aborted = a.signal.aborted || (err as Error)?.name === 'AbortError' || /abort/i.test((err as Error)?.constructor?.name ?? '');
        // The call may have been billed; with no usage to read, the worst case is booked (never under-count against a cap).
        cost += worst;
        await audit({ conversationId: conv.id, messageId: questionId, kind: 'model_call', engine: engine.name, model: engine.model, costUsd: worst, detail: { step, estimated: true, outcome: aborted ? 'aborted' : 'failed', error: errName(err) } });
        emitText(redactor.flush());
        if (aborted) {
          status = 'stopped';
          code = 'aborted';
        } else {
          status = 'error';
          code = 'engine_failed';
          a.emit('error', { code: 'engine_failed', message: STOP_NOTE.interrupted });
        }
        break;
      }
      this.d.caps.release(r.id);
      cost += res.usage.costUsd;
      usage.steps++;
      usage.input_tokens += res.usage.inputTokens;
      usage.output_tokens += res.usage.outputTokens;
      usage.cache_read_tokens += res.usage.cacheReadTokens;
      usage.cache_write_tokens += res.usage.cacheWriteTokens;
      usage.fallback = usage.fallback || res.usage.fallbackUsed;
      usage.model = res.usage.model;
      lastStop = res.stop;
      await audit({
        conversationId: conv.id, messageId: questionId, kind: 'model_call', engine: engine.name, model: res.usage.model,
        inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens, cacheReadTokens: res.usage.cacheReadTokens, cacheWriteTokens: res.usage.cacheWriteTokens,
        costUsd: res.usage.costUsd, detail: { step, stop: res.stop, fallback: res.usage.fallbackUsed, attempts: res.usage.attempts, tool_calls: res.toolCalls.map((c) => c.name) },
      });

      if (res.stop === 'refusal') {
        redactor.flush();
        answer = '';
        a.emit('reset', {});
        a.emit('refused', { code: 'model_refusal', message: REFUSAL_TEXT.model_refusal });
        emitText(REFUSAL_TEXT.model_refusal);
        status = 'refused';
        code = 'model_refusal';
        break;
      }
      if (res.stop !== 'tool_use') {
        if (res.stop === 'max_tokens') {
          emitText(redactor.flush());
          emitText(`\n\n(${STOP_NOTE.length})`);
          status = 'stopped';
          code = 'max_tokens';
        }
        break;
      }
      // ---- tools
      emitText(redactor.flush());
      // Text written before a tool call ends its own paragraph, so the answer after the tools never runs into it
      if (answer.trim() && !/\s$/.test(answer)) emitText('\n\n');
      const results: EngineToolResult[] = [];
      for (const call of res.toolCalls) {
        const out = await this.runTool(a, conv.id, questionId, call, audit);
        tools.push(out.summary);
        results.push(out.result);
        sources.push(out.result.content);
      }
      session.addToolResults(results);
      if (step === cfg.maxSteps - 1) {
        emitText(`\n\n${STOP_NOTE.steps}`);
        status = 'stopped';
        code = 'max_steps';
      }
    }
    emitText(redactor.flush());
    if (!answer.trim() && status === 'ok') {
      emitText(EMPTY_ANSWER);
      code = `empty_${lastStop || 'answer'}`;
    }
    const untraced = status === 'refused' ? [] : untracedNumbers(answer, sources);
    if (untraced.length) a.emit('notice', { code: 'untraced_numbers', numbers: untraced });
    return finish(
      { status, answer: answer.trim(), costUsd: cost, tools, untraced, code },
      { usage, redactions: redactor.removed, steps: usage.steps },
    );
  }

  private async runTool(
    a: AskInput,
    conversationId: string,
    questionId: string,
    call: { id: string; name: string; input: unknown },
    audit: (e: Omit<AuditEntry, 'rid' | 'userId' | 'userEmail' | 'userRole'>) => Promise<void>,
  ): Promise<{ summary: ToolRunSummary; result: EngineToolResult }> {
    const t0 = Date.now();
    const spec = toolByName(call.name);
    const allowed = !!spec && spec.roles.includes(a.user.role);
    const args = safeArgs(call.input);
    const label = spec?.label ?? call.name.slice(0, 40);
    a.emit('tool', { id: call.id, name: call.name.slice(0, 40), label, args, state: 'running' });
    const fail = async (status: number, refused: ToolRunSummary['refused'] | undefined, body: Record<string, unknown>) => {
      const ms = Date.now() - t0;
      await audit({ conversationId, messageId: questionId, kind: 'tool_call', toolName: call.name.slice(0, 60), toolArgs: args, toolStatus: status, toolMs: ms, detail: { refused: refused ?? null, error: body.error ?? null } });
      a.emit('tool', { id: call.id, name: call.name.slice(0, 40), label, args, state: refused ? 'refused' : 'error', status, ms });
      return {
        summary: { id: call.id, name: call.name.slice(0, 40), label, ok: false, status, ms, ...(refused ? { refused } : {}) },
        result: { id: call.id, content: JSON.stringify({ tool: call.name.slice(0, 40), ...body }), isError: true },
      };
    };
    if (!spec) return fail(404, 'unknown_tool', { error: 'unknown_tool', message: 'There is no such tool.' });
    if (!allowed) return fail(403, 'not_in_role', { error: 'not_available_for_this_role', message: 'This tool is not available for the signed-in user\'s role. Tell the user it is not available to the assistant for their role.' });
    const v = validateInput(spec.input_schema, call.input);
    if (!v.ok) return fail(400, 'invalid_input', { error: 'invalid_input', message: v.error });
    let outcome: ToolOutcome;
    try {
      const fixture = a.fixtures && Object.prototype.hasOwnProperty.call(a.fixtures, spec.name) ? a.fixtures[spec.name] : undefined;
      outcome = fixture !== undefined
        ? { status: 200, ok: true, result: fixture as Record<string, unknown>, routes: ['eval.fixture'] }
        : await withTimeout(spec.run({
          api: a.platform, lang: a.lang, dealerNames: this.d.cfg.dealerNames,
          user: { id: a.user.id, role: a.user.role }, conversationId,
          propose: this.d.actions ? (p) => this.d.actions!.propose({ ...p, userId: a.user.id, conversationId }) : undefined,
          confirmPaid: (this.d.cfg.paidConfirmRoles ?? ['expert', 'admin', 'superadmin']).includes(a.user.role as 'expert' | 'admin' | 'superadmin'),
        }, v.value), this.d.cfg.toolTimeoutMs);
    } catch (err) {
      return fail(504, undefined, { error: 'unavailable', message: 'The platform did not answer in time.', detail: errName(err) });
    }
    const shaped = shapeForEngine({ tool: spec.name, ...outcome.result }, { dropAlso: outcome.dropAlso, plainKeys: spec.plainKeys !== false });
    const ms = Date.now() - t0;
    await audit({
      conversationId, messageId: questionId, kind: 'tool_call', toolName: spec.name, toolArgs: v.value, toolStatus: outcome.status, toolMs: ms,
      detail: { routes: outcome.routes, ok: outcome.ok, redacted: shaped.redacted, truncated: shaped.truncated, result_chars: shaped.json.length },
    });
    a.emit('tool', { id: call.id, name: spec.name, label, args: v.value, state: outcome.ok ? 'done' : 'error', status: outcome.status, ms });
    if (outcome.action) {
      await audit({ conversationId, messageId: questionId, kind: 'tool_call', toolName: 'action_proposed', toolArgs: { action: outcome.action.id.slice(0, 8), vin: outcome.action.vin, paid: outcome.action.paid }, toolStatus: 200, toolMs: 0, detail: { estimate_usd: outcome.action.estimate_usd, will: outcome.action.will } });
      a.emit('action', { ...outcome.action });
    }
    return {
      summary: { id: call.id, name: spec.name, label, ok: outcome.ok, status: outcome.status, ms, ...(outcome.action ? { action: outcome.action } : {}) },
      result: { id: call.id, content: shaped.json, isError: !outcome.ok },
    };
  }
}

function titleOf(message: string): string {
  const one = message.replace(/\s+/g, ' ').trim();
  return one.length > 80 ? one.slice(0, 77) + '...' : one;
}

/** Tool arguments as the audit and the page see them: an object, at most 2 kB, every string redacted. */
function safeArgs(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { _not_an_object: true };
  const r = redactDeep(input as Record<string, unknown>).value;
  const s = JSON.stringify(r);
  return s.length <= 2048 ? r : { _too_large: s.length };
}

function errName(err: unknown): string {
  const e = err as { name?: string; status?: number; constructor?: { name?: string } };
  return `${e?.constructor?.name ?? e?.name ?? 'Error'}${typeof e?.status === 'number' ? ` ${e.status}` : ''}`.slice(0, 80);
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
