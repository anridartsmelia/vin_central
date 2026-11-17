/**
 * Who may poll a shared price.* job (security verify finding 'price.* job status is readable by any signed-in user via sequential
 * ids, with no throttling').
 *
 * A price lookup is shared: Python dedupes it, so the second user who asks for the same car is handed the FIRST user's job id
 * (ops.job.requested_by names only the first). The gateway notes every job id it hands to a user in a 202 (noteHanded), so that
 * user may poll it. Owner-only since 2026-10-21: anyone else (not admin, not the requester, not handed it here, and with no
 * audited read of the job's VIN - JobsApiService.mayReadShared) gets the 404 of an unknown id, audited as a denial. A user who
 * collects many 404s from GET /api/jobs/:id is answered 429 for a while. takeForeign (the old small budget of foreign ids) is
 * kept for reference and no longer used.
 *
 * Process memory only, bounded; nothing here is a secret, it only limits enumeration. Both limits are per user.
 */
const HANDED_TTL_MS = 6 * 3600_000;
const HANDED_MAX = 50_000;
export const FOREIGN_WINDOW_MS = 10 * 60_000;
export const FOREIGN_MAX = 6;
export const MISS_WINDOW_MS = 5 * 60_000;
export const MISS_MAX = 30;

const handed = new Map<string, number>();
const foreign = new Map<string, { since: number; ids: Set<string> }>();
const misses = new Map<string, { since: number; n: number }>();

const who = (email: string | null | undefined) => String(email ?? '').trim().toLowerCase();

function prune(now: number): void {
  if (handed.size <= HANDED_MAX) return;
  for (const [k, t] of handed) {
    if (now - t > HANDED_TTL_MS || handed.size > HANDED_MAX * 0.9) handed.delete(k);
    else break;
  }
}

/** The gateway handed this job id to this user (a 202 with Location /api/jobs/<id>). */
export function noteHanded(jobId: string, email: string | null | undefined, now = Date.now()): void {
  const u = who(email);
  if (!u || !jobId) return;
  const k = `${jobId}|${u}`;
  handed.delete(k);
  handed.set(k, now);
  prune(now);
}

export function wasHanded(jobId: string, email: string | null | undefined, now = Date.now()): boolean {
  const t = handed.get(`${jobId}|${who(email)}`);
  return t !== undefined && now - t <= HANDED_TTL_MS;
}

/** True while this user has read fewer than FOREIGN_MAX distinct foreign price jobs in the window (the id is counted). */
export function takeForeign(jobId: string, email: string | null | undefined, now = Date.now()): boolean {
  const u = who(email);
  if (!u) return false;
  let e = foreign.get(u);
  if (!e || now - e.since > FOREIGN_WINDOW_MS) {
    e = { since: now, ids: new Set() };
    foreign.set(u, e);
  }
  if (e.ids.has(jobId)) return true;
  if (e.ids.size >= FOREIGN_MAX) return false;
  e.ids.add(jobId);
  return true;
}

/** Counts a 404 for this user; true when the user is over the limit (the caller answers 429). */
export function noteMiss(email: string | null | undefined, now = Date.now()): boolean {
  const u = who(email);
  if (!u) return false;
  let e = misses.get(u);
  if (!e || now - e.since > MISS_WINDOW_MS) {
    e = { since: now, n: 0 };
    misses.set(u, e);
  }
  e.n += 1;
  if (misses.size > 10_000) for (const [k, v] of misses) if (now - v.since > MISS_WINDOW_MS) misses.delete(k);
  return e.n > MISS_MAX;
}

export function overMissLimit(email: string | null | undefined, now = Date.now()): boolean {
  const e = misses.get(who(email));
  return !!e && now - e.since <= MISS_WINDOW_MS && e.n > MISS_MAX;
}

/** Tests only. */
export function resetJobAccess(): void {
  handed.clear();
  foreign.clear();
  misses.clear();
}
