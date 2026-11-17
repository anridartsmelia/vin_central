import type { AssistantStorePort } from './assistant.store';

/**
 * The assistant's spend caps: a daily cap for the whole platform, a daily cap per user, a cap per question.
 *
 * Before EVERY model call the worst case of that call (all input at the dearest rate, plus max_tokens of output) is added to
 * what is already booked today plus what other questions on this instance have reserved and are still spending. If the sum
 * would pass a cap, the call is not made. So a cap is never passed by more than nothing on one instance; with several
 * instances (Kubernetes, two replicas) each one only knows its own reservations, so the global cap can be passed by at most the
 * worst case of the calls in flight on the other instances (documented in the release notes).
 */

export type CapCode = 'daily_cap_global' | 'daily_cap_user' | 'question_cap';

export interface CapLimits {
  dailyCapUsd: number;
  userDailyCapUsd: number;
  questionCapUsd: number;
  dayTimeZone: string;
}

export class CapLedger {
  private readonly reserved = new Map<number, number>();
  private readonly byUser = new Map<number, number>();
  private next = 1;

  constructor(private readonly store: AssistantStorePort, private readonly limits: CapLimits) {}

  /** Before a question: is any money left at all? */
  async precheck(userId: number): Promise<CapCode | null> {
    const [user, all] = await Promise.all([this.store.spentToday(userId, this.limits.dayTimeZone), this.store.spentToday(null, this.limits.dayTimeZone)]);
    if (all + this.reservedTotal() >= this.limits.dailyCapUsd) return 'daily_cap_global';
    if (user + (this.byUser.get(userId) ?? 0) >= this.limits.userDailyCapUsd) return 'daily_cap_user';
    return null;
  }

  /**
   * Reserve the worst case of the next call. Returns a reservation id, or the cap it would pass.
   * `questionSpent` is what this question has booked so far.
   */
  async reserve(userId: number, worstUsd: number, questionSpent: number): Promise<{ id: number } | { cap: CapCode }> {
    if (questionSpent + worstUsd > this.limits.questionCapUsd) return { cap: 'question_cap' };
    const [user, all] = await Promise.all([this.store.spentToday(userId, this.limits.dayTimeZone), this.store.spentToday(null, this.limits.dayTimeZone)]);
    if (all + this.reservedTotal() + worstUsd > this.limits.dailyCapUsd) return { cap: 'daily_cap_global' };
    if (user + (this.byUser.get(userId) ?? 0) + worstUsd > this.limits.userDailyCapUsd) return { cap: 'daily_cap_user' };
    const id = this.next++;
    this.reserved.set(id, worstUsd);
    this.byUser.set(userId, (this.byUser.get(userId) ?? 0) + worstUsd);
    this.owner.set(id, userId);
    return { id };
  }

  private readonly owner = new Map<number, number>();

  /** After the call's real cost is booked (or the call failed). */
  release(id: number): void {
    const usd = this.reserved.get(id);
    const user = this.owner.get(id);
    if (usd === undefined || user === undefined) return;
    this.reserved.delete(id);
    this.owner.delete(id);
    const left = (this.byUser.get(user) ?? 0) - usd;
    if (left > 1e-9) this.byUser.set(user, left);
    else this.byUser.delete(user);
  }

  private reservedTotal(): number {
    let s = 0;
    for (const v of this.reserved.values()) s += v;
    return s;
  }

  limitsView(): CapLimits {
    return { ...this.limits };
  }
}
