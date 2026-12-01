/**
 * Every source gives two answers: did the check of the source work (ok, or failed with a reason), and when it worked, was
 * the car there (found / not_found). This file reads both from what the platform already records about a VIN, without
 * changing any of it:
 *
 *   apiauctions   apiauctions_records (record_count > 0: found; 0: not found). A failed request leaves no row, only the
 *                 collection's gathering_jobs row (dead_letter + last_error).
 *   nhtsa         nhtsa_decodes (a decoded Make: found; none: not found). A failed request: gathering_jobs as above.
 *   carfax        carfax_reports, which records failures too: Success found, NotFound not found, Timeout / Error /
 *                 CapReached / NotConfigured failed.
 *   autohelperbot autohelperbot_records (found) and the worker's scrape_jobs: a finished job with result.found = false is
 *                 "not found" (the worker since the 2026-12 scraper); an error job is a failure with the worker's message.
 *                 A worker that never took the job shows only in gathering_jobs ("did not finish within ...").
 *
 * The newest piece of evidence wins, except that a failure the collection recorded loses to data the same collection
 * wrote (CarFax writes its NotFound row and then throws, so its gathering row says dead_letter for an answer).
 */

export const SOURCE_KEYS = ['apiauctions', 'nhtsa', 'carfax', 'autohelperbot'] as const;
export type SourceKey = (typeof SOURCE_KEYS)[number];

/** Why a source could not be checked. The app says each in Georgian. */
export type FailReason =
  | 'worker_offline'
  | 'auth'
  | 'connection'
  | 'limit'
  | 'not_configured'
  | 'busy'
  | 'scrapers_off'
  | 'other';

export interface SourceOutcome {
  source: SourceKey;
  /** ok: the source answered. failed: it could not be checked (reason). waiting: the collection is still asking it. */
  check: 'ok' | 'failed' | 'waiting';
  /** Set when check is ok. */
  car: 'found' | 'not_found' | null;
  /** Set when check is failed. */
  reason: FailReason | null;
  /** The source's own words (English), for operators. */
  detail: string | null;
  /** Asked during this check; false when an answer held from before was reused. */
  asked: boolean;
  /** When the answer was produced. */
  at: Date | null;
}

export interface GatheringEvidence {
  status: string;
  lastError: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

/** What the platform holds about one VIN, newest row of each kind. */
export interface Evidence {
  apiauctions: { recordCount: number; at: Date } | null;
  nhtsa: { make: string | null; at: Date } | null;
  carfax: { status: string; message: string | null; at: Date } | null;
  ahbRecord: { at: Date } | null;
  ahbJob: { status: string; message: string | null; found: boolean | null; at: Date } | null;
  /** The VIN's newest collection, per source (gathering_jobs keeps only the newest run). */
  gathering: Partial<Record<SourceKey, GatheringEvidence>>;
}

/** The pre-2026-12 worker reported AutoHelperBot's "no lot" page as an error with this text. */
export const AHB_LEGACY_NOT_FOUND = /\/car-search\b|no lot was found|has no lot/i;

/** The reason behind a source's failure message. Order matters: the first match wins. */
export function failReason(message: string | null | undefined): FailReason {
  const m = message ?? '';
  if (/switched off on this instance/i.test(m)) return 'scrapers_off';
  if (/did not finish within|is a worker online/i.test(m)) return 'worker_offline';
  if (/could not be queued|job is already \w+/i.test(m)) return 'busy';
  if (/spend cap|cap ?reached|rate limit|too many requests|\b429\b|quota/i.test(m)) return 'limit';
  if (/login rejected|login could not be verified|login failed|unauthori[sz]ed|forbidden|\b401\b|invalid (api )?(key|token)/i.test(m))
    return 'auth';
  if (/not configured|is not set|missing (api )?(key|token)/i.test(m)) return 'not_configured';
  if (
    /timed? ?out|timeout|etimedout|econnreset|econnrefused|enotfound|eai_again|net::err|socket hang up|fetch failed|network|\b50[234]\b|bad gateway|service unavailable|could not navigate/i.test(
      m,
    )
  )
    return 'connection';
  return 'other';
}

function ok(source: SourceKey, car: 'found' | 'not_found', at: Date | null, detail: string | null = null): SourceOutcome {
  return { source, check: 'ok', car, reason: null, detail, asked: false, at };
}

function failed(source: SourceKey, reason: FailReason, detail: string | null, at: Date | null): SourceOutcome {
  return { source, check: 'failed', car: null, reason, detail, asked: false, at };
}

const CARFAX_FAILED: Record<string, FailReason> = {
  Timeout: 'connection',
  CapReached: 'limit',
};

/** What the stored rows say, ignoring the collection's own bookkeeping. Null when nothing is stored. */
export function dataOutcome(source: SourceKey, ev: Evidence): SourceOutcome | null {
  switch (source) {
    case 'apiauctions':
      return ev.apiauctions ? ok(source, ev.apiauctions.recordCount > 0 ? 'found' : 'not_found', ev.apiauctions.at) : null;
    case 'nhtsa':
      return ev.nhtsa ? ok(source, ev.nhtsa.make?.trim() ? 'found' : 'not_found', ev.nhtsa.at) : null;
    case 'carfax': {
      const c = ev.carfax;
      if (!c) return null;
      if (c.status === 'Success') return ok(source, 'found', c.at);
      if (c.status === 'NotFound') return ok(source, 'not_found', c.at, c.message);
      if (c.status === 'NotConfigured') {
        return failed(source, /login failed/i.test(c.message ?? '') ? 'auth' : 'not_configured', c.message, c.at);
      }
      return failed(source, CARFAX_FAILED[c.status] ?? failReason(c.message), c.message ?? c.status, c.at);
    }
    case 'autohelperbot': {
      // A record is held: the car is there (and the AI reads it), whatever a later job said.
      if (ev.ahbRecord) return ok(source, 'found', ev.ahbRecord.at);
      const job = ev.ahbJob;
      if (!job) return null;
      if (job.status === 'success') {
        if (job.found === false || AHB_LEGACY_NOT_FOUND.test(job.message ?? '')) return ok(source, 'not_found', job.at, job.message);
        return failed(source, 'other', job.message ?? 'the worker finished without a record', job.at);
      }
      if (job.status === 'error' && AHB_LEGACY_NOT_FOUND.test(job.message ?? '')) return ok(source, 'not_found', job.at, job.message);
      return failed(source, failReason(job.message), job.message ?? `worker job ${job.status}`, job.at);
    }
  }
}

const ACTIVE = new Set(['pending', 'running']);
const FAILED = new Set(['failed', 'dead_letter']);

/**
 * One source's two answers for a check created at `since`. `collecting`: the check's collection is still in flight, so a
 * source without an answer yet is waiting rather than failed.
 */
export function classify(source: SourceKey, ev: Evidence, collecting: boolean, since: Date): SourceOutcome {
  const g = ev.gathering[source];
  const data = dataOutcome(source, ev);
  // While collecting, a source the collection is asking (or has not reached yet: its row is from an older collection) is
  // waiting, unless it already has the car (a source with the car is kept, not asked again).
  if (collecting && ((g && ACTIVE.has(g.status)) || ((!g || g.createdAt.getTime() < since.getTime()) && data?.car !== 'found'))) {
    return { source, check: 'waiting', car: null, reason: null, detail: null, asked: true, at: null };
  }
  let out: SourceOutcome;
  if (g && FAILED.has(g.status)) {
    // Data that has the car is held and read by the AI, so a later failed refresh does not hide it. Otherwise the failure
    // stands unless the same collection wrote the answer (CarFax records NotFound, then throws).
    out =
      data && (data.car === 'found' || (data.at && data.at.getTime() >= g.createdAt.getTime()))
        ? data
        : failed(source, failReason(g.lastError), g.lastError, g.finishedAt ?? g.createdAt);
  } else if (data) {
    out = data;
  } else {
    out = failed(source, 'other', g ? `collection ${g.status} without an answer` : 'not asked', g?.finishedAt ?? null);
  }
  return { ...out, asked: !!out.at && out.at.getTime() >= since.getTime() };
}

export function classifyAll(ev: Evidence, collecting: boolean, since: Date): SourceOutcome[] {
  return SOURCE_KEYS.map((s) => classify(s, ev, collecting, since));
}

/** What a finished collection means for the check. */
export type Verdict =
  /** At least one history source has the car: the AI answers (a partial answer when another source failed). */
  | 'found'
  /** Every history source answered and none has the car: say so, no AI. */
  | 'not_found'
  /** No history source has the car, and at least one could not be checked: the user may try again. */
  | 'sources_failed';

/**
 * The sources that say whether the car exists. NHTSA only decodes the VIN's pattern (the maker, the model year): it answers
 * for nearly any well-formed VIN, a car never sold or built included, so it does not count as finding the car.
 */
export const HISTORY_SOURCES: readonly SourceKey[] = ['apiauctions', 'carfax', 'autohelperbot'];

export function verdict(outcomes: SourceOutcome[]): Verdict {
  const history = outcomes.filter((o) => HISTORY_SOURCES.includes(o.source));
  if (history.some((o) => o.car === 'found')) return 'found';
  return history.some((o) => o.check === 'failed') ? 'sources_failed' : 'not_found';
}

/** Sources a check again asks again: those that failed or did not have the car. Sources with the car are kept. */
export function toAskAgain(outcomes: SourceOutcome[]): SourceKey[] {
  return outcomes.filter((o) => o.car !== 'found').map((o) => o.source);
}

/** Whether a check again brought anything the earlier answer did not read: a source that has the car and was asked now. */
export function newData(outcomes: SourceOutcome[]): boolean {
  return outcomes.some((o) => o.car === 'found' && o.asked);
}
