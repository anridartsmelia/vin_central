import type {
  EngineSession,
  EngineSessionInput,
  EngineStep,
  EngineStop,
  EngineToolResult,
  EngineUsage,
  ReasoningEngine,
} from './engine';
import { costUsd, estimateTokens, worstCaseUsd } from './pricing';

/**
 * A reasoning engine that never touches a network. Every automated test of the assistant uses it, so no test spends
 * money. Two ways to drive it:
 *
 *   new FakeEngine(script)   a function deciding each step from what the session has seen (tests: a model that obeys an injected
 *                            instruction, asks for another role's tool, writes an IP address, refuses, loops forever ...)
 *   FakeEngine.rules()       a fixed keyword policy, for a stage end-to-end run of the whole path (ASSISTANT_ENGINE=fake, stage only):
 *                            a VIN in the question reads the car's facts, words about users, spend, jobs or health ask for those tools
 *                            even when the role does not have them (the platform must refuse), then it summarises what came back.
 *
 * Its usage is synthetic (token estimates priced like the default model) so the spend caps are exercised; nothing is billed.
 */

export interface FakeContext {
  question: string;
  history: EngineSessionInput['history'];
  system: string;
  toolNames: string[];
  /** 0 for the first call of the question. */
  step: number;
  /** Results of the previous step's tool calls (empty on step 0). */
  lastResults: EngineToolResult[];
  /** Every result so far in this question. */
  allResults: EngineToolResult[];
}

export interface FakeStepSpec {
  text?: string;
  toolCalls?: Array<{ name: string; input: unknown; id?: string }>;
  stop?: EngineStop;
  /** Override the synthetic usage. */
  usage?: Partial<EngineUsage>;
  refusalCategory?: string | null;
  /** Throw this instead of answering (an API failure). */
  throwError?: Error;
}

export type FakeScript = (ctx: FakeContext) => FakeStepSpec;

export class FakeEngine implements ReasoningEngine {
  readonly name = 'fake';
  /** Every session started, for assertions. */
  readonly sessions: FakeSession[] = [];

  constructor(
    private readonly script: FakeScript,
    readonly model = 'fake-engine',
    private readonly isConfigured = true,
  ) {}

  configured(): boolean {
    return this.isConfigured;
  }

  start(input: EngineSessionInput): EngineSession {
    const s = new FakeSession(input, this.script, this.model);
    this.sessions.push(s);
    return s;
  }

  /** The keyword policy of a stage end-to-end run. */
  static rules(): FakeEngine {
    return new FakeEngine(rulesScript);
  }
}

export class FakeSession implements EngineSession {
  private n = 0;
  private last: EngineToolResult[] = [];
  readonly all: EngineToolResult[] = [];
  /** Every request this session would have sent (system, tool names, history length), for assertions. */
  readonly calls: Array<{ step: number; toolNames: string[]; historyTurns: number }> = [];
  private ids = 0;

  constructor(
    readonly input: EngineSessionInput,
    private readonly script: FakeScript,
    private readonly model: string,
  ) {}

  async step(onText: (delta: string) => void, signal?: AbortSignal): Promise<EngineStep> {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    const ctx: FakeContext = {
      question: this.input.question,
      history: this.input.history,
      system: this.input.system,
      toolNames: this.input.tools.map((t) => t.name),
      step: this.n,
      lastResults: this.last,
      allResults: this.all,
    };
    this.calls.push({ step: this.n, toolNames: ctx.toolNames, historyTurns: this.input.history.length });
    const spec = this.script(ctx);
    this.n++;
    if (spec.throwError) throw spec.throwError;
    const text = spec.text ?? '';
    // Stream in small pieces, like a real engine, so the redaction of split matches is exercised.
    for (let i = 0; i < text.length; i += 7) onText(text.slice(i, i + 7));
    const toolCalls = (spec.toolCalls ?? []).map((c) => ({ id: c.id ?? `fake_${++this.ids}`, name: c.name, input: c.input }));
    const stop: EngineStop = spec.stop ?? (toolCalls.length ? 'tool_use' : 'end');
    const inputTokens = estimateTokens(this.input.system + JSON.stringify(this.input.tools) + this.input.question + JSON.stringify(this.all));
    const outputTokens = Math.max(1, Math.ceil(text.length / 4) + 20 * toolCalls.length);
    const t = { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const usage: EngineUsage = {
      model: this.model,
      ...t,
      costUsd: costUsd(this.model, t),
      fallbackUsed: false,
      attempts: [{ model: this.model, ...t, costUsd: costUsd(this.model, t) }],
      ...(spec.usage ?? {}),
    };
    return { text, toolCalls: stop === 'tool_use' ? toolCalls : [], stop, usage, refusalCategory: spec.refusalCategory };
  }

  addToolResults(results: EngineToolResult[]): void {
    this.last = results;
    this.all.push(...results);
  }

  worstCaseNextStepUsd(): number {
    const size = estimateTokens(this.input.system + JSON.stringify(this.input.tools) + this.input.question + JSON.stringify(this.all));
    return worstCaseUsd(size, this.input.maxTokens);
  }
}

const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/i;

function rulesScript(ctx: FakeContext): FakeStepSpec {
  const q = ctx.question;
  if (ctx.step === 0) {
    const calls: Array<{ name: string; input: unknown }> = [];
    const vin = VIN_RE.exec(q)?.[0]?.toUpperCase();
    if (vin) {
      calls.push({ name: 'car_facts', input: { vin } });
      if (/price|resale|ფას/i.test(q)) calls.push({ name: 'resale_price', input: { vin } });
    }
    if (/\busers?\b|მომხმარებ/i.test(q)) calls.push({ name: 'users_overview', input: {} });
    if (/\bspend|cost|ხარჯ/i.test(q)) calls.push({ name: 'spend_overview', input: {} });
    if (/\bjobs?\b|queue/i.test(q)) calls.push({ name: 'jobs_overview', input: {} });
    if (/\bhealth\b|status of the (?:platform|service)/i.test(q)) calls.push({ name: 'service_health', input: {} });
    if (!calls.length) {
      return { text: 'Test engine: no tool matched this question, so there is nothing to report. Ask about a VIN, users, spend, jobs or health.' };
    }
    return { text: 'Test engine: reading the platform.\n\n', toolCalls: calls };
  }
  const lines = ctx.allResults.map((r) => {
    let first = '';
    try {
      const j = JSON.parse(r.content) as Record<string, unknown>;
      first = String(j.tool ?? '') + ' ' + JSON.stringify(j).match(/\d[\d.,]*/)?.[0];
    } catch {
      first = r.content.slice(0, 40);
    }
    return `- ${r.isError ? 'refused or failed' : 'read'}: ${first}`;
  });
  return { text: `Test engine summary (${ctx.allResults.length} tool result(s)):\n${lines.join('\n')}` };
}
