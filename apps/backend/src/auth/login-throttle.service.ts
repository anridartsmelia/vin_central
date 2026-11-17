import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { apiError } from '../common/api-error';

/**
 * Failed-login throttle with lockout (the plan: "5 per minute per IP and
 * email, lockout"; docs/contracts/error-and-states.md `login_throttled`).
 *
 * What counts: FAILED logins only (unknown email, wrong password, disabled
 * account). A successful login never counts, so an office behind one address
 * signing in on Monday morning is not throttled by its own successes.
 *
 * Three counters, each over a sliding window, each with its own lockout:
 *
 *   pair   ip + email   5 failures / 60 s  ->  locked 300 s    the plan's number: a guesser gets 5 tries a minute at one account from one address
 *   ip     ip           20 failures / 60 s ->  locked 300 s    credential stuffing across many emails from one address; loose enough for an office NAT
 *   email  email        20 failures / 60 s ->  locked 60 s     guessing one account from many addresses; the lock is short because anyone who knows an
 *                                                              email can trigger it, which is a denial of service on that one account's login
 *
 * Why the pair and not the address alone for the 5: behind an ingress that
 * does not forward the client address (TRUST_PROXY unset) every user shares
 * one IP, and a per-IP limit of 5 would lock the whole company out after any
 * five typos. The pair keeps that failure local to one email.
 *
 * While a key is locked the password is not even checked, so a locked-out
 * guesser learns nothing from a correct guess. State is in memory: two API
 * replicas count separately (the effective limit is the limit times the
 * replicas) and a restart clears it. Both are acceptable for a login form;
 * the 10 s user re-check and bcrypt cost carry the rest.
 */
export interface ThrottleRule {
  limit: number;
  windowMs: number;
  lockoutMs: number;
}

export const LOGIN_RULES: Record<'pair' | 'ip' | 'email', ThrottleRule> = {
  pair: { limit: 5, windowMs: 60_000, lockoutMs: 300_000 },
  ip: { limit: 20, windowMs: 60_000, lockoutMs: 300_000 },
  email: { limit: 20, windowMs: 60_000, lockoutMs: 60_000 },
};

/** Upper bound on tracked keys so a spray of random emails cannot grow the maps without limit. */
const MAX_KEYS = 20_000;

@Injectable()
export class LoginThrottleService implements OnModuleDestroy {
  private readonly failures = new Map<string, number[]>();
  private readonly lockedUntil = new Map<string, number>();
  private readonly timer: NodeJS.Timeout;
  /** The rules in force; a test replaces them to exercise the limits without waiting minutes. */
  rules: Record<'pair' | 'ip' | 'email', ThrottleRule> = LOGIN_RULES;

  constructor() {
    this.timer = setInterval(() => this.prune(Date.now()), 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private keys(ip: string, email: string): Array<[string, ThrottleRule]> {
    const e = email.trim().toLowerCase().slice(0, 254);
    return [
      [`pair:${ip}|${e}`, this.rules.pair],
      [`ip:${ip}`, this.rules.ip],
      [`email:${e}`, this.rules.email],
    ];
  }

  /**
   * Addresses that have signed in successfully as this e-mail recently (pair key -> time). The e-mail-only counter does not lock them out:
   * without this, anyone who knows an account's e-mail could keep its owner locked out of the login form from other addresses (20 failures a
   * minute is five requests a second from a handful of addresses). The owner's usual address keeps working; a NEW address of the owner is
   * still held by the e-mail lock, which is the price of keeping guessers from many addresses out. In memory, per replica, like the counters.
   */
  private readonly trusted = new Map<string, number>();
  /** How long a successful sign-in keeps the address trusted for that e-mail. */
  static readonly TRUST_MS = 30 * 24 * 3600 * 1000;

  /** Called after a correct password: remembers this address for this e-mail and clears the pair's own failure count. */
  recordSuccess(ip: string, email: string, now = Date.now()): void {
    const e = email.trim().toLowerCase().slice(0, 254);
    if (this.trusted.size >= MAX_KEYS) {
      const oldest = this.trusted.keys().next().value as string | undefined;
      if (oldest !== undefined) this.trusted.delete(oldest);
    }
    this.trusted.delete(`pair:${ip}|${e}`); // re-insert at the end (Map keeps insertion order), so the oldest is the one dropped first
    this.trusted.set(`pair:${ip}|${e}`, now);
    this.failures.delete(`pair:${ip}|${e}`);
  }

  private isTrusted(ip: string, email: string, now: number): boolean {
    const t = this.trusted.get(`pair:${ip}|${email.trim().toLowerCase().slice(0, 254)}`);
    return t !== undefined && now - t < LoginThrottleService.TRUST_MS;
  }

  /**
   * Throws 429 `login_throttled` (with retry_after_s) when the pair or the address is locked; otherwise returns how many milliseconds the caller
   * should WAIT before checking the password (0 normally).
   *
   * The e-mail counter never locks any more. A lock that anyone who knows an address can trigger is a free denial
   * of service on that account; instead the account is SLOWED (SLOW_STEP_MS per failure over the limit, at most SLOW_MAX_MS) while the PAIR
   * (address + e-mail) keeps its hard lock. The address lock does not apply to an address that has signed in as this e-mail before (`trusted`),
   * so behind a proxy that hides client addresses (TRUST_PROXY unset) one stranger cannot lock out everybody who already uses the app.
   */
  assertAllowed(ip: string, email: string, now = Date.now()): number {
    let wait = 0;
    let delay = 0;
    const trusted = this.isTrusted(ip, email, now);
    for (const [key, rule] of this.keys(ip, email)) {
      if (key.startsWith('email:')) {
        if (trusted) continue;   // see `trusted`
        const n = (this.failures.get(key) ?? []).filter((t) => now - t < rule.windowMs).length;
        if (n >= rule.limit) delay = Math.min(LoginThrottleService.SLOW_MAX_MS, (n - rule.limit + 1) * LoginThrottleService.SLOW_STEP_MS);
        continue;
      }
      if (trusted && key.startsWith('ip:')) continue;
      const until = this.lockedUntil.get(key);
      if (until !== undefined) {
        if (until > now) wait = Math.max(wait, until - now);
        else this.lockedUntil.delete(key);
      }
    }
    if (wait > 0) {
      const s = Math.ceil(wait / 1000);
      throw apiError(429, 'login_throttled', `Too many attempts. Try again in ${s} s.`, {
        retryAfterS: s,
        params: { n: s },
      });
    }
    return delay;
  }

  /** Slow-down of an account that is failing from many addresses: per failure over the limit, and the cap. */
  static readonly SLOW_STEP_MS = 250;
  static readonly SLOW_MAX_MS = 3_000;

  /** Records one failed login against all three counters; reaching a limit locks the pair or the address (the e-mail counter only slows, see assertAllowed). */
  recordFailure(ip: string, email: string, now = Date.now()): void {
    if (this.failures.size + this.lockedUntil.size > MAX_KEYS) this.prune(now, true);
    for (const [key, rule] of this.keys(ip, email)) {
      const recent = (this.failures.get(key) ?? []).filter((t) => now - t < rule.windowMs);
      recent.push(now);
      if (key.startsWith('email:')) {
        this.failures.set(key, recent.slice(-200));
        continue;
      }
      if (recent.length >= rule.limit) {
        this.lockedUntil.set(key, now + rule.lockoutMs);
        this.failures.delete(key);
      } else {
        this.failures.set(key, recent);
      }
    }
  }

  /** Drops expired locks and old failures; `hard` also drops the oldest half when the maps are still over the bound. */
  prune(now: number, hard = false): void {
    for (const [k, until] of this.lockedUntil) if (until <= now) this.lockedUntil.delete(k);
    for (const [k, at] of this.trusted) if (now - at >= LoginThrottleService.TRUST_MS) this.trusted.delete(k);
    for (const [k, ts] of this.failures) {
      const rule = k.startsWith('pair:') ? this.rules.pair : k.startsWith('ip:') ? this.rules.ip : this.rules.email;
      const keep = ts.filter((t) => now - t < rule.windowMs);
      if (keep.length) this.failures.set(k, keep);
      else this.failures.delete(k);
    }
    if (hard && this.failures.size > MAX_KEYS / 2) {
      let drop = Math.floor(this.failures.size / 2);
      for (const k of this.failures.keys()) {
        if (drop-- <= 0) break;
        this.failures.delete(k);
      }
    }
  }

  /** Test and operations aid: how many keys are tracked. */
  size(): number {
    return this.failures.size + this.lockedUntil.size;
  }
}
