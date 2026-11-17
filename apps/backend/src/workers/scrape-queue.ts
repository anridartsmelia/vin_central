import type { ServiceClientInfo } from '../auth/service-token.service';

/**
 * The scrape queue's vocabulary, shared by the worker API and the tests.
 * The wire contract with the scraper (apps/scrapers/vinworker/CAPABILITIES.md) and the SQL
 * (platform-db/sql/ops/0100_jobs_scheduler.sql) are the sources of truth; this file only
 * shapes the data between them.
 */

export const SCRAPE_QUEUE = 'scrape';

/**
 * Lease for a worker that does not ask for one: the old behaviour (a job presumed dead after
 * 45 minutes, no heartbeat). A worker that sends `leaseSeconds` and heartbeats gets the lease it
 * asked for, within these bounds.
 */
export const DEFAULT_LEASE_SECONDS = 45 * 60;
export const MIN_LEASE_SECONDS = 30;
export const MAX_LEASE_SECONDS = 86_400;

/** What a scraper without a capability list (the old worker, behind WORKER_TOKEN_LEGACY) is taken to be: never the office VPN. */
export const LEGACY_DEFAULT_CAPABILITIES = ['scrape.copart', 'scrape.iaai', 'scrape.myauto'];

const CAPABILITY_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const MAX_CAPABILITIES = 32;

/** The capabilities a source needs from a worker (mirrors ops.scrape_capabilities in SQL). */
export function requiredCapabilities(source: string): string[] {
  return source === 'autohelperbot' ? ['scrape.autohelperbot', 'office-vpn'] : [`scrape.${source}`];
}

/** A claim body's `capabilities`: only well-formed names survive, at most 32, no duplicates. Anything else is ignored. */
export function sanitizeCapabilities(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const c of raw) {
    if (typeof c !== 'string' || !CAPABILITY_RE.test(c) || out.includes(c)) continue;
    out.push(c);
    if (out.length >= MAX_CAPABILITIES) break;
  }
  return out;
}

export interface EffectiveCapabilities {
  /** What the claim may use: the worker's own list cut down to what its service token class may advertise. */
  effective: string[];
  /** What the worker advertised but its token class does not grant (never used; logged). */
  dropped: string[];
}

/**
 * A worker says what it can do; its token says what it MAY say. The claim uses the intersection, so a token
 * that is not granted `office-vpn` can never receive an AutoHelperBot job whatever the worker claims.
 *
 * The old shared WORKER_TOKEN carries no grants. Behind WORKER_TOKEN_LEGACY a worker that advertises nothing is
 * taken to be a plain scraper (copart, iaai, myauto: never the VPN); one that advertises capabilities is believed,
 * because nothing can be checked, which is one more reason that flag is off by default.
 */
export function effectiveCapabilities(advertisedRaw: unknown, client: Pick<ServiceClientInfo, 'capabilities' | 'legacy'> | undefined): EffectiveCapabilities {
  const advertised = sanitizeCapabilities(advertisedRaw);
  if (!client) return { effective: [], dropped: advertised };
  if (client.legacy) {
    return { effective: advertised.length ? advertised : [...LEGACY_DEFAULT_CAPABILITIES], dropped: [] };
  }
  const granted = new Set(client.capabilities);
  return {
    effective: advertised.filter((c) => granted.has(c)),
    dropped: advertised.filter((c) => !granted.has(c)),
  };
}

export function clampLeaseSeconds(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LEASE_SECONDS;
  return Math.min(MAX_LEASE_SECONDS, Math.max(MIN_LEASE_SECONDS, Math.round(n)));
}

/** A lease token as the worker sends it (a UUID) or null; anything else is "no token". */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseLeaseToken(raw: unknown): string | null {
  return typeof raw === 'string' && UUID_RE.test(raw) ? raw.toLowerCase() : null;
}

/** A row of public.scrape_jobs as the worker sees a claimed job (the entity's camelCase plus the lease). */
export interface ClaimedJob {
  id: number;
  source: string;
  args: Record<string, unknown>;
  status: string;
  triggerType: string;
  requestedBy: string | null;
  workerId: string | null;
  message: string | null;
  result: Record<string, unknown> | null;
  createdAt: string | null;
  claimedAt: string | null;
  finishedAt: string | null;
  capabilities: string[];
  attempts: number;
  maxAttempts: number;
  cancelRequested: boolean;
  leaseToken?: string;
  leaseExpiresAt?: string | null;
  leaseSeconds?: number;
}

const iso = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** snake_case row of public.scrape_jobs -> the shape the worker API has always answered with. `withLease` adds the lease fields (claim only). */
export function mapScrapeRow(row: Record<string, any>, withLease = false, leaseSeconds?: number): ClaimedJob {
  const job: ClaimedJob = {
    id: Number(row.id),
    source: String(row.source),
    args: (row.args ?? {}) as Record<string, unknown>,
    status: String(row.status),
    triggerType: String(row.trigger_type ?? 'manual'),
    requestedBy: row.requested_by ?? null,
    workerId: row.worker_id ?? null,
    message: row.message ?? null,
    result: (row.result ?? null) as Record<string, unknown> | null,
    createdAt: iso(row.created_at),
    claimedAt: iso(row.claimed_at),
    finishedAt: iso(row.finished_at),
    capabilities: Array.from(new Set([...requiredCapabilities(String(row.source)), ...((row.capabilities as string[] | null) ?? [])])).sort(),
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 3),
    cancelRequested: Boolean(row.cancel_requested),
  };
  if (withLease && row.lease_token) {
    job.leaseToken = String(row.lease_token);
    job.leaseExpiresAt = iso(row.lease_expires_at);
    if (leaseSeconds !== undefined) job.leaseSeconds = leaseSeconds;
  }
  return job;
}
