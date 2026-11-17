import { randomBytes } from 'crypto';
import { SPEND_SOURCE, type PaidSource } from '../reports/report-catalog';
import { UNIT_COST_CENTS } from '../settings/settings.service';

/**
 * Actions the assistant may PROPOSE but never carry out by itself: a VIN report that pays a source (a fresh CarFax,
 * APIAuctions or AI-assessment fetch). The tool stores the exact request here and the chat page shows a card; only the person's
 * click on Confirm (POST /api/assistant/actions/:id/confirm, with their own session and the CSRF header) runs it.
 *
 * Why the engine cannot confirm: there is no tool that confirms, the id is 32 random bytes the engine never needs to see twice,
 * and confirm checks that the caller is the same signed-in user and the same conversation the action was proposed in. An action
 * is single-use and expires after ttlMs. Kept in this process's memory: with several API replicas a confirm must reach the
 * replica that proposed it (on stage there is one); a restart drops pending actions, which only means the person asks again.
 */

export type ActionState = 'pending' | 'confirmed' | 'cancelled';

export interface ReportActionRequest {
  vin: string;
  modules: string[];
  repair_usd?: number | null;
  lang: 'en' | 'ka';
  refresh: Record<string, boolean>;
  confirm_spend: true;
}

export interface PendingAction {
  id: string;
  kind: 'report';
  userId: number;
  conversationId: string;
  request: ReportActionRequest;
  /** The paid sources this action fetches fresh (and pays for). */
  paid: string[];
  /** What POST /api/reports/estimate said, in cents, or null when it could not say. */
  estimateCents: number | null;
  /** Per paid module: what the run will do (paid_call, not_configured, needs_role, ...). */
  will: Record<string, string>;
  createdAt: number;
  expiresAt: number;
  state: ActionState;
}

/** What the engine, the stream and the stored message see of an action: never anything a person could not see in the card. */
export interface PendingActionView {
  id: string;
  kind: 'report';
  vin: string;
  paid: string[];
  modules: string[];
  estimate_usd: number | null;
  /**
   * What each paid source adds to estimate_usd, so the card can show one line per item with its price: the unit
   * cost the estimate itself adds up (reports.service estimateFor, UNIT_COST_CENTS) when the source will pay, 0 when it will
   * not run (not_configured, needs_role). The engine never sees it (tools.ts gives the engine its own body).
   */
  prices_usd: Record<string, number>;
  will: Record<string, string>;
  expires_at: string;
  state: ActionState;
}

export type TakeResult = { ok: true; action: PendingAction } | { ok: false; code: 'not_found' | 'expired' | 'used' | 'not_yours' };

export const ACTION_ID_RE = /^[A-Za-z0-9_-]{43}$/;

export class PendingActions {
  private readonly items = new Map<string, PendingAction>();

  constructor(
    private readonly ttlMs = 15 * 60_000,
    private readonly now: () => number = () => Date.now(),
    private readonly perUserLimit = 20,
  ) {}

  propose(a: Omit<PendingAction, 'id' | 'createdAt' | 'expiresAt' | 'state'>): PendingActionView {
    this.prune();
    const mine = [...this.items.values()].filter((x) => x.userId === a.userId && x.state === 'pending');
    if (mine.length >= this.perUserLimit) {
      // the oldest pending one makes room: a person who asked twenty times has not clicked the first
      const oldest = mine.sort((x, y) => x.createdAt - y.createdAt)[0];
      this.items.delete(oldest.id);
    }
    const t = this.now();
    const action: PendingAction = { ...a, id: randomBytes(32).toString('base64url'), createdAt: t, expiresAt: t + this.ttlMs, state: 'pending' };
    this.items.set(action.id, action);
    return viewOf(action);
  }

  /** Confirm: the same user, the same conversation, still pending, not expired. Marks it used before anything runs. */
  take(id: string, userId: number, conversationId: string | null): TakeResult {
    if (!ACTION_ID_RE.test(id)) return { ok: false, code: 'not_found' };
    const a = this.items.get(id);
    if (!a) return { ok: false, code: 'not_found' };
    if (a.userId !== userId || (conversationId !== null && a.conversationId !== conversationId)) return { ok: false, code: 'not_yours' };
    if (a.state !== 'pending') return { ok: false, code: 'used' };
    if (this.now() > a.expiresAt) {
      this.items.delete(id);
      return { ok: false, code: 'expired' };
    }
    a.state = 'confirmed';
    return { ok: true, action: a };
  }

  cancel(id: string, userId: number): TakeResult {
    if (!ACTION_ID_RE.test(id)) return { ok: false, code: 'not_found' };
    const a = this.items.get(id);
    if (!a) return { ok: false, code: 'not_found' };
    if (a.userId !== userId) return { ok: false, code: 'not_yours' };
    if (a.state !== 'pending') return { ok: false, code: 'used' };
    a.state = 'cancelled';
    return { ok: true, action: a };
  }

  private prune(): void {
    const t = this.now();
    for (const [k, v] of this.items) if (t > v.expiresAt + this.ttlMs) this.items.delete(k);
  }
}

export function viewOf(a: PendingAction): PendingActionView {
  return {
    id: a.id,
    kind: a.kind,
    vin: a.request.vin,
    paid: [...a.paid],
    modules: [...a.request.modules],
    estimate_usd: a.estimateCents === null ? null : Math.round(a.estimateCents) / 100,
    prices_usd: pricesOf(a),
    will: { ...a.will },
    expires_at: new Date(a.expiresAt).toISOString(),
    state: a.state,
  };
}

/** Per paid source, the cents the estimate adds for it (the same table reports.service estimateFor sums), in USD. */
export function pricesOf(a: Pick<PendingAction, 'paid' | 'will'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of a.paid) {
    const key = (SPEND_SOURCE as Record<string, string>)[s as PaidSource];
    const cents = a.will[s] === 'paid_call' && key ? UNIT_COST_CENTS[key] ?? 0 : 0;
    out[s] = Math.round(cents) / 100;
  }
  return out;
}
