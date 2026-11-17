/**
 * The reasoning-engine port of the assistant.
 *
 * The engine is ONLY the reasoning step: given a system text, a tool list, the earlier turns and the question, it streams text
 * and asks for tool calls. Everything else lives in the platform's own code and does not change when the engine does:
 *   the tools and what each role may call (tools/tools.ts), the knowledge packs (knowledge/), the conversation store and audit
 *   (assistant.store.ts), the spend caps (caps.ts), the redaction (security/), the eval set (eval/).
 * A home-made engine replaces Claude by implementing ReasoningEngine and being bound to REASONING_ENGINE instead of ClaudeEngine.
 *
 * Engine-specific transcript state (for Claude: thinking blocks that must be replayed unchanged inside one question's tool loop)
 * stays inside the EngineSession; the platform stores only plain text of earlier turns, so stored conversations do not depend on
 * the engine that produced them.
 */

export interface EngineToolDef {
  name: string;
  description: string;
  /** JSON Schema of the input (type object). */
  input_schema: Record<string, unknown>;
}

export interface EngineToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** One priced attempt inside a step (a step that fell back to another model has two). */
export interface EngineAttemptUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

export interface EngineUsage {
  /** The model that produced the step's answer. */
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  /** A fallback model served (part of) this step. */
  fallbackUsed: boolean;
  attempts: EngineAttemptUsage[];
}

export type EngineStop = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface EngineStep {
  /** The visible text of this step (already streamed through onText). */
  text: string;
  toolCalls: EngineToolCall[];
  stop: EngineStop;
  usage: EngineUsage;
  /** Only for stop = refusal; informational. */
  refusalCategory?: string | null;
}

export interface EngineTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface EngineSessionInput {
  /** Stable per role: rules + the role's knowledge pack. Never per user, never a date (it is the cached prefix). */
  system: string;
  /** Sorted by name, stable per role. */
  tools: EngineToolDef[];
  /** Earlier turns of the conversation, plain text, oldest first. */
  history: EngineTurn[];
  question: string;
  maxTokens: number;
}

export interface EngineToolResult {
  id: string;
  /** Already shaped and redacted JSON text. */
  content: string;
  isError: boolean;
}

export interface EngineSession {
  /** One model call. Text deltas go to onText as they arrive. */
  step(onText: (delta: string) => void, signal?: AbortSignal): Promise<EngineStep>;
  /** The results of the previous step's tool calls (all of them, in one go). */
  addToolResults(results: EngineToolResult[]): void;
  /** An upper bound in USD of the next step: the whole input at the uncached price of the dearest model, plus max_tokens of output. */
  worstCaseNextStepUsd(): number;
}

export interface ReasoningEngine {
  /** 'claude', 'fake', later the home-made one. */
  readonly name: string;
  readonly model: string;
  /** False: the assistant answers "not configured" and nothing is sent anywhere. */
  configured(): boolean;
  start(input: EngineSessionInput): EngineSession;
}

export const REASONING_ENGINE = Symbol('REASONING_ENGINE');

export function zeroUsage(model: string): EngineUsage {
  return { model, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, fallbackUsed: false, attempts: [] };
}
