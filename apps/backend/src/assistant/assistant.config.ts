import { checkSelfUrl } from './tools/platform-client';
import type { Effort } from './engine/claude.engine';

/**
 * Settings of the assistant. Environment names only, values never logged:
 *
 *   ASSISTANT_ANTHROPIC_API_KEY  the engine key. The stage start script fills it from ANTHROPIC_API_KEY in the host file
 *                                assistant-stage.env (mode 600). Absent or empty: the assistant answers "not configured" and the
 *                                rest of the app is unaffected. Deliberately NOT the plain ANTHROPIC_API_KEY setting, which the
 *                                existing AI-assessment module reads: putting a key there would also switch on that paid feature.
 *   ASSISTANT_ENABLED            default true; false switches the assistant off whatever the key.
 *   ASSISTANT_ENGINE             claude (default) | fake (only with VIN_STAGE=1: the keyword test engine, spends nothing)
 *   ASSISTANT_MODEL              default claude-opus-5-5
 *   ASSISTANT_EFFORT             default low (low|medium|high|xhigh|max)
 *   ASSISTANT_DAILY_CAP_USD      default 5    whole platform, per day
 *   ASSISTANT_USER_DAILY_CAP_USD default 1    per user, per day
 *   ASSISTANT_QUESTION_CAP_USD   default 0.5  one question (all its steps)
 *   ASSISTANT_DAY_TZ             default Asia/Tbilisi (when "today" starts)
 *   ASSISTANT_MAX_STEPS          default 6    model calls per question
 *   ASSISTANT_MAX_TOKENS         default 6000 output tokens per model call (thinking included)
 *   ASSISTANT_HISTORY_TURNS      default 8    earlier messages sent with a question (plain text)
 *   ASSISTANT_MAX_CONCURRENT     default 4    questions in flight on this instance (one per user)
 *   ASSISTANT_DEALER_NAMES       default false: dealer tools send ids, scores and cities, not names
 *   ASSISTANT_SELF_URL           default http://127.0.0.1:<PORT>; must be a loopback address of this server
 *   ASSISTANT_TOOL_TIMEOUT_MS    default 60000
 *   ASSISTANT_PAID_CONFIRM_ROLES default expert,admin,superadmin: the roles that must press Confirm in the chat before a report
 * pays a source. A role left out pays straight away (the platform's spend caps still apply).
 */
export interface AssistantConfig {
  enabled: boolean;
  engine: 'claude' | 'fake';
  model: string;
  effort: Effort;
  dailyCapUsd: number;
  userDailyCapUsd: number;
  questionCapUsd: number;
  dayTimeZone: string;
  maxSteps: number;
  maxTokens: number;
  historyTurns: number;
  maxConcurrent: number;
  dealerNames: boolean;
  selfUrl: string;
  toolTimeoutMs: number;
  maxQuestionChars: number;
  /** Roles that must confirm a paid fetch in the chat. */
  paidConfirmRoles: readonly ('expert' | 'admin' | 'superadmin')[];
}

const ROLES = ['expert', 'admin', 'superadmin'] as const;

function roleList(get: Get, key: string, def: readonly (typeof ROLES)[number][]): (typeof ROLES)[number][] {
  const raw = get(key);
  if (raw === undefined || raw.trim() === '') return [...def];
  if (raw.trim().toLowerCase() === 'none') return [];
  const out = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const r of out) if (!(ROLES as readonly string[]).includes(r)) throw new Error(`${key} lists an unknown role: ${r.slice(0, 20)}`);
  return [...new Set(out)] as (typeof ROLES)[number][];
}

type Get = (key: string) => string | undefined;

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

function num(get: Get, key: string, def: number, min: number, max: number): number {
  const raw = (get(key) ?? '').trim();
  if (!raw) return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${key} must be a number from ${min} to ${max}`);
  return n;
}

function bool(get: Get, key: string, def: boolean): boolean {
  const raw = (get(key) ?? '').trim().toLowerCase();
  if (!raw) return def;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(`${key} must be true or false`);
}

export function readAssistantConfig(get: Get): AssistantConfig {
  const engine = ((get('ASSISTANT_ENGINE') ?? '').trim() || 'claude') as AssistantConfig['engine'];
  if (engine !== 'claude' && engine !== 'fake') throw new Error('ASSISTANT_ENGINE must be claude or fake');
  if (engine === 'fake' && (get('VIN_STAGE') ?? '').trim() !== '1') throw new Error('ASSISTANT_ENGINE=fake is allowed only on stage (VIN_STAGE=1)');
  const effort = ((get('ASSISTANT_EFFORT') ?? '').trim() || 'low') as Effort;
  if (!EFFORTS.includes(effort)) throw new Error(`ASSISTANT_EFFORT must be one of ${EFFORTS.join(', ')}`);
  const model = (get('ASSISTANT_MODEL') ?? '').trim() || 'claude-opus-5-5';
  if (!/^[a-z0-9][a-z0-9.-]{2,60}$/.test(model)) throw new Error('ASSISTANT_MODEL is not a model id');
  const tz = (get('ASSISTANT_DAY_TZ') ?? '').trim() || 'Asia/Tbilisi';
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    throw new Error('ASSISTANT_DAY_TZ is not a time zone');
  }
  const port = (get('PORT') ?? '').trim() || '3001';
  const selfUrl = checkSelfUrl((get('ASSISTANT_SELF_URL') ?? '').trim() || `http://127.0.0.1:${port}`);
  return {
    enabled: bool(get, 'ASSISTANT_ENABLED', true),
    engine,
    model,
    effort,
    dailyCapUsd: num(get, 'ASSISTANT_DAILY_CAP_USD', 5, 0, 10000),
    userDailyCapUsd: num(get, 'ASSISTANT_USER_DAILY_CAP_USD', 1, 0, 10000),
    questionCapUsd: num(get, 'ASSISTANT_QUESTION_CAP_USD', 0.5, 0, 1000),
    dayTimeZone: tz,
    maxSteps: num(get, 'ASSISTANT_MAX_STEPS', 6, 1, 20),
    maxTokens: num(get, 'ASSISTANT_MAX_TOKENS', 6000, 512, 64000),
    historyTurns: num(get, 'ASSISTANT_HISTORY_TURNS', 8, 0, 40),
    maxConcurrent: num(get, 'ASSISTANT_MAX_CONCURRENT', 4, 1, 64),
    dealerNames: bool(get, 'ASSISTANT_DEALER_NAMES', false),
    selfUrl,
    toolTimeoutMs: num(get, 'ASSISTANT_TOOL_TIMEOUT_MS', 60000, 1000, 300000),
    maxQuestionChars: 4000,
    paidConfirmRoles: roleList(get, 'ASSISTANT_PAID_CONFIRM_ROLES', ROLES),
  };
}
