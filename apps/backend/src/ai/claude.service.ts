import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';

/**
 * List price, USD per million tokens (platform.claude.com/docs/en/about-claude/
 * pricing, checked 2026-09-14). Unknown models fall back to the most expensive
 * entry: over-reporting spend is recoverable, under-reporting it against a hard
 * cap is not.
 */
const PRICES: Record<string, { in: number; out: number }> = {
  'claude-opus-5': { in: 5.0, out: 25.0 },
  'claude-sonnet-5': { in: 2.0, out: 10.0 },
  'claude-haiku-4-5-20251001': { in: 1.0, out: 5.0 },
};
const priceFor = (model: string) =>
  PRICES[model] ??
  Object.values(PRICES).reduce((a, b) => (b.out > a.out ? b : a));

export interface CallUsage {
  inputTokens: number;
  outputTokens: number;
  cacheRead: number;
  costCents: number;
}

/**
 * The SDK throws a plain Error when the model's JSON does not satisfy the
 * schema. There is no dedicated error class to match on, so match the message.
 */
function isSchemaFailure(e: unknown): boolean {
  return e instanceof Error && /Failed to parse structured output/i.test(e.message);
}

export interface ParseResult<T> {
  data: T;
  usage: CallUsage;
}

@Injectable()
export class ClaudeService {
  private readonly logger = new Logger(ClaudeService.name);
  private client: Anthropic | null = null;
  readonly model: string;
  readonly effort: string;

  constructor(private readonly config: ConfigService) {
    this.model = this.config.get<string>('AI_MODEL', 'claude-opus-5');
    this.effort = this.config.get<string>('AI_EFFORT', 'high');
  }

  /** True when a credential is present; the UI hides the trigger otherwise. */
  isConfigured(): boolean {
    return !!(
      this.config.get<string>('ANTHROPIC_API_KEY') ??
      process.env.ANTHROPIC_API_KEY ??
      process.env.ANTHROPIC_AUTH_TOKEN
    );
  }

  private get sdk(): Anthropic {
    if (!this.client) {
      // Zero-arg: resolves ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / an
      // `ant auth login` profile. The key never passes through our own code.
      this.client = new Anthropic();
    }
    return this.client;
  }

  /**
   * One structured-output call. The system prompt carries a cache breakpoint
   * because it is byte-identical across every VIN.
   *
   * Streamed rather than awaited in one shot: at high effort with eight photos
   * the SDK refuses a non-streaming request that could exceed its ten-minute
   * ceiling. `finalMessage()` still returns the parsed object, so the streaming
   * is purely a transport detail — nothing above this line changes.
   */
  async parse<T extends z.ZodType>(
    label: string,
    system: string,
    content: Anthropic.ContentBlockParam[],
    schema: T,
    opts: {
      effort?: string;
      maxTokens?: number;
      attempts?: number;
      model?: string;
      thinking?: boolean;
    } = {},
  ): Promise<ParseResult<z.infer<T>>> {
    const attempts = Math.max(1, opts.attempts ?? 2);
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.parseOnce(label, system, content, schema, opts);
      } catch (e) {
        // Constrained decoding should make the schema unbreakable, but an
        // occasional response still fails validation. That is transient, and
        // the alternative is discarding a whole assessment — so try once more.
        // Everything else (auth, rate limits, refusals) must not be retried.
        if (!isSchemaFailure(e)) throw e;
        if (attempt >= attempts) {
          throw new ServiceUnavailableException(
            `${label}: the model's output did not match the schema on ` +
              `${attempts} attempts — ${e instanceof Error ? e.message : String(e)}`,
          );
        }
        this.logger.warn(
          `${label}: structured output failed validation, retrying ` +
            `(attempt ${attempt + 1}/${attempts})`,
        );
      }
    }
  }

  private async parseOnce<T extends z.ZodType>(
    label: string,
    system: string,
    content: Anthropic.ContentBlockParam[],
    schema: T,
    opts: { effort?: string; maxTokens?: number; model?: string; thinking?: boolean },
  ): Promise<ParseResult<z.infer<T>>> {
    const maxTokens = opts.maxTokens ?? 16000;
    const model = opts.model ?? this.model;
    let response;
    try {
      response = await this.sdk.messages
        .stream({
          model,
          max_tokens: maxTokens,
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          // Off for mechanical work. Thinking tokens are billed as output, and
          // on the translation pass they were most of an 11k-token response
          // that had nothing to reason about.
          ...(opts.thinking === false ? {} : { thinking: { type: 'adaptive' as const } }),
          output_config: {
            effort: (opts.effort ?? this.effort) as 'low' | 'medium' | 'high' | 'xhigh' | 'max',
            format: zodOutputFormat(schema),
          },
          messages: [{ role: 'user', content }],
        })
        .finalMessage();
    } catch (e) {
      if (isSchemaFailure(e)) throw e; // let parse() decide whether to retry
      throw new ServiceUnavailableException(`${label}: ${this.explain(e)}`);
    }

    if (response.stop_reason === 'refusal') {
      const cat = response.stop_details?.category ?? 'unspecified';
      throw new ServiceUnavailableException(
        `${label}: the model declined this request (${cat})`,
      );
    }
    if (!response.parsed_output) {
      if (response.stop_reason === 'max_tokens') {
        throw new ServiceUnavailableException(
          `${label}: hit the ${maxTokens.toLocaleString()}-token ceiling before the ` +
            `JSON closed (${response.usage.output_tokens.toLocaleString()} output ` +
            `tokens used). Raise max_tokens or lower AI_MAX_IMAGES.`,
        );
      }
      throw new ServiceUnavailableException(
        `${label}: no structured output (stop_reason=${response.stop_reason})`,
      );
    }

    const u = response.usage;
    const price = priceFor(model);
    const usage: CallUsage = {
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      cacheRead: u.cache_read_input_tokens ?? 0,
      costCents: Math.round(
        ((u.input_tokens / 1e6) * price.in + (u.output_tokens / 1e6) * price.out) * 100,
      ),
    };
    this.logger.log(
      `${label} [${model}]: ${u.input_tokens} in / ${u.output_tokens} out ` +
        `(cache ${usage.cacheRead}) ≈ ${usage.costCents}¢`,
    );
    return { data: response.parsed_output as z.infer<T>, usage };
  }

  /** Most-specific first: 'fix your key' and 'wait and retry' need different answers. */
  private explain(e: unknown): string {
    if (e instanceof Anthropic.AuthenticationError) {
      return 'API key rejected — check ANTHROPIC_API_KEY.';
    }
    if (e instanceof Anthropic.PermissionDeniedError) {
      return 'The key lacks access to this model.';
    }
    if (e instanceof Anthropic.NotFoundError) {
      return `Model '${this.model}' not found — check AI_MODEL.`;
    }
    if (e instanceof Anthropic.RateLimitError) {
      return 'Rate limited — retry shortly, or lower AI_MAX_IMAGES.';
    }
    if (e instanceof Anthropic.APIConnectionError) {
      return 'Could not reach the Anthropic API.';
    }
    if (e instanceof Anthropic.APIError) {
      return `API error ${e.status}: ${e.message}`;
    }
    return e instanceof Error ? e.message : String(e);
  }
}
