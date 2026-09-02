/**
 * KIR-8 — CANONICAL GATHERING STATUS VOCABULARY.
 *
 * This file is the single source of truth for per-VIN gathering status.
 * The orchestrator (KIR-50) sets it; the dashboard (KIR-9) displays it.
 * Do not invent status strings elsewhere — import from here.
 */

/** Status of the whole gathering effort for one VIN. */
export const VIN_STATUS = {
  /** Requested, no source has started yet. */
  PENDING: 'pending',
  /** At least one source is currently running. */
  GATHERING: 'gathering',
  /** Every source finished successfully. */
  READY: 'ready',
  /** Finished, but some sources failed — usable data, incomplete. */
  PARTIAL: 'partial',
  /** Finished and every source failed — no usable data. */
  ERROR: 'error',
} as const;

export type VinStatus = (typeof VIN_STATUS)[keyof typeof VIN_STATUS];

export const VIN_STATUSES: VinStatus[] = Object.values(VIN_STATUS);

/** Status of a single source's job within a VIN's gathering run. */
export const JOB_STATUS = {
  PENDING: 'pending',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  /** Retries exhausted — parked in the dead-letter queue for inspection. */
  DEAD_LETTER: 'dead_letter',
  /** Source had nothing to do (e.g. already cached and not forced). */
  SKIPPED: 'skipped',
} as const;

export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

/** Human-readable copy for the UI — keeps wording consistent everywhere. */
export const VIN_STATUS_LABEL: Record<VinStatus, string> = {
  pending: 'Queued',
  gathering: 'Gathering…',
  ready: 'Ready',
  partial: 'Partial',
  error: 'Failed',
};

/** True when no further change is expected without a new run. */
export const isTerminal = (s: VinStatus): boolean =>
  s === VIN_STATUS.READY || s === VIN_STATUS.PARTIAL || s === VIN_STATUS.ERROR;

/**
 * Derive a VIN's status from its per-source jobs.
 * This is THE rule the orchestrator applies — kept here so status can never
 * drift between the writer and the readers.
 */
export function deriveVinStatus(jobs: { status: JobStatus }[]): VinStatus {
  if (jobs.length === 0) return VIN_STATUS.PENDING;

  const has = (s: JobStatus) => jobs.some((j) => j.status === s);
  const count = (s: JobStatus) => jobs.filter((j) => j.status === s).length;

  // Anything still in flight → gathering.
  if (has(JOB_STATUS.RUNNING)) return VIN_STATUS.GATHERING;
  // Nothing started yet → pending.
  if (jobs.every((j) => j.status === JOB_STATUS.PENDING)) return VIN_STATUS.PENDING;
  // Some queued, some done → still gathering.
  if (has(JOB_STATUS.PENDING)) return VIN_STATUS.GATHERING;

  const succeeded = count(JOB_STATUS.SUCCEEDED) + count(JOB_STATUS.SKIPPED);
  const failed = count(JOB_STATUS.FAILED) + count(JOB_STATUS.DEAD_LETTER);

  if (failed === 0) return VIN_STATUS.READY;
  if (succeeded === 0) return VIN_STATUS.ERROR;
  return VIN_STATUS.PARTIAL;
}
