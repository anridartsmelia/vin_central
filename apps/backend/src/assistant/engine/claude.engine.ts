import Anthropic from '@anthropic-ai/sdk';
import type {
  EngineAttemptUsage,
  EngineSession,
  EngineSessionInput,
  EngineStep,
  EngineStop,
  EngineToolCall,
  EngineToolResult,
  EngineUsage,
  ReasoningEngine,
} from './engine';
import { costUsd, estimateTokens, worstCaseUsd } from './pricing';

/**
 * The Claude adapter: the ONLY file of the assistant that knows about the Anthropic API (claude-api skill, TypeScript SDK
 * `@anthropic-ai/sdk`, documented calls only: client.beta.messages.stream, stream.on('text'), stream.finalMessage()).
 *
 * Request shape (fixed per role, so the prefix caches):
 *   model claude-opus-5-5, effort low (output_config.effort; this model's default is medium, so it is set explicitly),
 *   adaptive thinking (the only mode this model accepts), streaming,
 *   server-side refusal fallback: betas ['server-side-fallback-2026-07-01'] + fallbacks 'default',
 *   prompt caching: an explicit breakpoint on the system block (tools render before system, so tools + system cache together)
 *   plus top-level automatic caching for the growing tail of one question's tool loop,
 *   client tools with eager_input_streaming (every input is validated by the platform before it runs).
 *
 * The key is passed explicitly from the server environment (ASSISTANT_ANTHROPIC_API_KEY, filled from the host file's
 * ANTHROPIC_API_KEY by the start script). It is never logged, never sent to the browser, never read from anywhere else: the
 * zero-argument client is deliberately not used, so the AI-assessment module's own ANTHROPIC_API_KEY setting stays separate.
 */

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ClaudeEngineOptions {
  apiKey: string | undefined;
  model: string;
  effort: Effort;
  /** Per request, milliseconds (the SDK unit). */
  timeoutMs?: number;
  /** Tests inject a stub with the same `beta.messages.stream` surface; production builds the SDK client. */
  clientFactory?: () => Pick<Anthropic, 'beta'>;
}

export class ClaudeEngine implements ReasoningEngine {
  readonly name = 'claude';
  private client: Pick<Anthropic, 'beta'> | null = null;

  constructor(private readonly opts: ClaudeEngineOptions) {}

  get model(): string {
    return this.opts.model;
  }

  configured(): boolean {
    return typeof this.opts.apiKey === 'string' && this.opts.apiKey.trim().length > 0;
  }

  private sdk(): Pick<Anthropic, 'beta'> {
    if (!this.client) {
      this.client = this.opts.clientFactory
        ? this.opts.clientFactory()
        : new Anthropic({ apiKey: this.opts.apiKey, maxRetries: 2, timeout: this.opts.timeoutMs ?? 120_000 });
    }
    return this.client;
  }

  start(input: EngineSessionInput): EngineSession {
    if (!this.configured()) throw new Error('the reasoning engine is not configured');
    return new ClaudeSession(this.sdk(), input, this.opts.model, this.opts.effort);
  }
}

type BetaBlock = Anthropic.Beta.BetaContentBlock;
type StreamBody = Parameters<Anthropic['beta']['messages']['stream']>[0];

/** Thrown when a step must not be repeated (text was already shown) and its tool input could not be parsed. */
export class EngineStreamError extends Error {}

export class ClaudeSession implements EngineSession {
  private readonly messages: Anthropic.Beta.BetaMessageParam[] = [];
  private readonly tools: Anthropic.Beta.BetaTool[];
  private readonly system: Anthropic.Beta.BetaTextBlockParam[];

  constructor(
    private readonly client: Pick<Anthropic, 'beta'>,
    private readonly input: EngineSessionInput,
    private readonly model: string,
    private readonly effort: Effort,
  ) {
    // Earlier turns as plain text (no thinking blocks are replayed across questions, so no stored transcript can be "edited");
    // the first message must be the user's.
    for (const t of input.history) {
      if (!this.messages.length && t.role !== 'user') continue;
      if (t.text.trim()) this.messages.push({ role: t.role, content: t.text });
    }
    this.messages.push({ role: 'user', content: input.question });
    this.tools = input.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.input_schema as Anthropic.Beta.BetaTool.InputSchema,
      eager_input_streaming: true,
    }));
    this.system = [{ type: 'text', text: input.system, cache_control: { type: 'ephemeral' } }];
  }

  /** The request body of the next step (read by the adapter's own tests). */
  params(): StreamBody {
    return {
      model: this.model,
      max_tokens: this.input.maxTokens,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: this.effort },
      system: this.system,
      tools: this.tools,
      cache_control: { type: 'ephemeral' },
      messages: this.messages,
    };
  }

  async step(onText: (delta: string) => void, signal?: AbortSignal): Promise<EngineStep> {
    for (let attempt = 0; ; attempt++) {
      let shown = 0;
      const stream = this.client.beta.messages.stream(this.params(), { signal });
      stream.on('text', (delta: string) => {
        shown += delta.length;
        onText(delta);
      });
      let msg: Anthropic.Beta.BetaMessage;
      try {
        msg = await stream.finalMessage();
      } catch (err) {
        // API errors (rate limit, overload, auth, abort) go to the caller. Anything else is the SDK failing to parse a streamed
        // tool input: re-issue the same request once, but only when nothing was shown yet (no duplicated text).
        if (err instanceof Anthropic.APIError || attempt >= 1 || shown > 0) {
          if (!(err instanceof Anthropic.APIError) && shown > 0) throw new EngineStreamError('the answer stream broke after text was shown');
          throw err;
        }
        continue;
      }
      return this.finish(msg);
    }
  }

  private finish(msg: Anthropic.Beta.BetaMessage): EngineStep {
    const content = msg.content as BetaBlock[];
    const lastFallback = content.map((b) => b.type).lastIndexOf('fallback');
    const text = content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    // Tool calls made by a model that then declined (before the last fallback marker) were never answered: ignore them.
    const toolCalls: EngineToolCall[] = content
      .slice(lastFallback + 1)
      .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
      .map((b) => ({ id: b.id, name: b.name, input: b.input }));

    // Echo the assistant turn back unchanged, except what must be dropped after a mid-output fallback: thinking, redacted
    // thinking and tool calls before the last fallback marker (and the marker itself, an audit block only).
    const echo = content.filter((b, i) => {
      if (b.type === 'fallback') return false;
      if (i < lastFallback && (b.type === 'thinking' || b.type === 'redacted_thinking' || b.type === 'tool_use' || b.type === 'server_tool_use')) return false;
      return true;
    });
    const stop = mapStop(msg.stop_reason);
    if (stop === 'tool_use' || stop === 'end' || stop === 'max_tokens') {
      this.messages.push({ role: 'assistant', content: echo as unknown as Anthropic.Beta.BetaContentBlockParam[] });
    }
    return {
      text,
      toolCalls: stop === 'tool_use' ? toolCalls : [],
      stop,
      usage: usageOf(msg, this.model),
      refusalCategory: stop === 'refusal' ? (msg.stop_details?.category ?? null) : undefined,
    };
  }

  addToolResults(results: EngineToolResult[]): void {
    this.messages.push({
      role: 'user',
      content: results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content, is_error: r.isError })),
    });
  }

  worstCaseNextStepUsd(): number {
    const size = estimateTokens(JSON.stringify({ s: this.input.system, t: this.tools, m: this.messages }));
    return worstCaseUsd(size, this.input.maxTokens);
  }
}

function mapStop(r: Anthropic.Beta.BetaStopReason | null): EngineStop {
  switch (r) {
    case 'end_turn':
    case 'stop_sequence':
      return 'end';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

/** Per-attempt usage is the billing truth when present (usage.iterations); the top-level usage covers only the last attempt. */
export function usageOf(msg: Anthropic.Beta.BetaMessage, requested: string): EngineUsage {
  const u = msg.usage;
  const attempts: EngineAttemptUsage[] = [];
  const iters = (u?.iterations ?? []) as unknown as Array<Record<string, unknown>>;
  let fallbackUsed = false;
  if (iters.length) {
    for (const it of iters) {
      const model = typeof it.model === 'string' && it.model ? it.model : requested;
      if (it.type === 'fallback_message') fallbackUsed = true;
      const t = {
        inputTokens: num(it.input_tokens),
        outputTokens: num(it.output_tokens),
        cacheReadTokens: num(it.cache_read_input_tokens),
        cacheWriteTokens: num(it.cache_creation_input_tokens),
      };
      attempts.push({ model, ...t, costUsd: costUsd(model, t) });
    }
  } else {
    const t = {
      inputTokens: num(u?.input_tokens),
      outputTokens: num(u?.output_tokens),
      cacheReadTokens: num(u?.cache_read_input_tokens),
      cacheWriteTokens: num(u?.cache_creation_input_tokens),
    };
    attempts.push({ model: msg.model || requested, ...t, costUsd: costUsd(msg.model || requested, t) });
  }
  const sum = (k: keyof Omit<EngineAttemptUsage, 'model'>) => attempts.reduce((a, b) => a + b[k], 0);
  return {
    model: msg.model || requested,
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    cacheReadTokens: sum('cacheReadTokens'),
    cacheWriteTokens: sum('cacheWriteTokens'),
    costUsd: Math.round(sum('costUsd') * 1e6) / 1e6,
    fallbackUsed,
    attempts,
  };
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
