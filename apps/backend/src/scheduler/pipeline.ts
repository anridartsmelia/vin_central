import { isValidTimeZone, parseCron } from './cron';

/**
 * Pipeline definitions: the nightly DAG and anything like it (the step catalogue belongs to the nightly pipeline, not built yet).
 *
 * Stored as JSON in app_settings under the key `pipelines`:
 *
 *   { "version": 1,
 *     "pipelines": {
 *       "nightly": {
 *         "enabled": true,
 *         "schedule": "0 2 * * *",          5-field cron; absent = run by hand only
 *         "timezone": "Asia/Tbilisi",       default
 *         "holdable": true,                 a demo hold stops it from starting and from enqueueing further steps
 *         "catchUpMinutes": 60,             a slot missed by less than this (scheduler was down) still starts
 *         "maxRunMinutes": 480,             a run older than this is cancelled and marked failed
 *         "steps": [
 *           { "id": "freeze_warehouse", "kind": "freeze.warehouse", "queue": "batch", "after": [],
 *             "payload": {}, "capabilities": [], "priority": 0, "maxAttempts": 2, "onFail": "stop",
 *             "when": null },
 *           { "id": "dealers", "kind": "dealers.nightly", "queue": "batch", "after": ["freshness"],
 *             "when": { "step": "freshness", "path": "ok", "equals": true } } ] } } }
 *
 * `onFail`: "stop" (default) = a failed or cancelled step makes every step after it skipped; "continue" = the steps after it run
 * anyway. `when`: the step runs only if the named upstream step succeeded and its job result has the value at `path`
 * (dot path; "equals" compares, without it the value must be truthy); otherwise it is skipped, which is how "dealers is skipped if
 * the freshness gate fails" is written.
 */

export type StepStatus = 'pending' | 'queued' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';
export type RunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'skipped';

export interface WhenDef {
  step: string;
  path: string;
  equals?: unknown;
}

export interface StepDef {
  id: string;
  kind: string;
  queue: 'estimate' | 'batch' | 'gpu';
  after: string[];
  payload: Record<string, unknown>;
  capabilities: string[];
  priority: number;
  maxAttempts: number;
  onFail: 'stop' | 'continue';
  when: WhenDef | null;
}

export interface PipelineDef {
  name: string;
  enabled: boolean;
  schedule: string | null;
  timezone: string;
  holdable: boolean;
  catchUpMinutes: number;
  maxRunMinutes: number;
  steps: StepDef[];
}

export const MAX_STEPS = 60;
const NAME_RE = /^[a-z][a-z0-9_.-]{0,39}$/;
const STEP_RE = /^[a-z][a-z0-9_]{0,39}$/;
const KIND_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const CAP_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const QUEUES = ['estimate', 'batch', 'gpu'];

export interface ParsedPipelines {
  pipelines: Record<string, PipelineDef>;
  /** One line per problem; a pipeline with a problem is NOT in `pipelines` (it does not run) and the rest is unaffected. */
  errors: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Reads and checks one pipeline. Throws an Error whose message names the field. */
export function parsePipeline(name: string, raw: unknown): PipelineDef {
  if (!NAME_RE.test(name)) throw new Error(`the name "${name}" must match ${NAME_RE}`);
  if (!isObj(raw)) throw new Error('the definition must be an object');
  const timezone = raw.timezone === undefined ? 'Asia/Tbilisi' : String(raw.timezone);
  if (!isValidTimeZone(timezone)) throw new Error(`timezone "${timezone}" is not a known time zone`);
  let schedule: string | null = null;
  if (raw.schedule !== undefined && raw.schedule !== null && raw.schedule !== '') {
    schedule = String(raw.schedule);
    try {
      parseCron(schedule);
    } catch (e) {
      throw new Error(`schedule: ${(e as Error).message}`);
    }
  }
  const num = (v: unknown, dflt: number, lo: number, hi: number, label: string): number => {
    if (v === undefined || v === null) return dflt;
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${label} must be a number from ${lo} to ${hi}`);
    return Math.trunc(n);
  };
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) throw new Error('steps must be a non-empty array');
  if (raw.steps.length > MAX_STEPS) throw new Error(`at most ${MAX_STEPS} steps`);

  const steps: StepDef[] = [];
  const ids = new Set<string>();
  for (const [i, s] of raw.steps.entries()) {
    if (!isObj(s)) throw new Error(`steps[${i}] must be an object`);
    const id = String(s.id ?? '');
    if (!STEP_RE.test(id)) throw new Error(`steps[${i}].id "${id}" must match ${STEP_RE}`);
    if (ids.has(id)) throw new Error(`step "${id}" is defined twice`);
    ids.add(id);
    const kind = String(s.kind ?? '');
    if (!KIND_RE.test(kind)) throw new Error(`step ${id}: kind "${kind}" must match ${KIND_RE}`);
    const queue = String(s.queue ?? 'batch');
    if (!QUEUES.includes(queue)) throw new Error(`step ${id}: queue must be one of ${QUEUES.join(', ')}`);
    const after = s.after === undefined ? [] : s.after;
    if (!Array.isArray(after) || after.some((a) => typeof a !== 'string')) throw new Error(`step ${id}: after must be a list of step ids`);
    const payload = s.payload === undefined || s.payload === null ? {} : s.payload;
    if (!isObj(payload)) throw new Error(`step ${id}: payload must be an object`);
    if (JSON.stringify(payload).length > 65_536) throw new Error(`step ${id}: payload is larger than 64 kB (write the data to the data root and pass its path)`);
    const capabilities = s.capabilities === undefined ? [] : s.capabilities;
    if (!Array.isArray(capabilities) || capabilities.some((c) => typeof c !== 'string' || !CAP_RE.test(c))) throw new Error(`step ${id}: capabilities must be a list of names like "gpu"`);
    const onFail = s.onFail === undefined ? 'stop' : String(s.onFail);
    if (onFail !== 'stop' && onFail !== 'continue') throw new Error(`step ${id}: onFail must be "stop" or "continue"`);
    let when: WhenDef | null = null;
    if (s.when !== undefined && s.when !== null) {
      if (!isObj(s.when) || typeof s.when.step !== 'string' || typeof s.when.path !== 'string' || !s.when.path) {
        throw new Error(`step ${id}: when needs "step" and "path"`);
      }
      when = { step: s.when.step, path: s.when.path };
      if ('equals' in s.when) when.equals = s.when.equals;
    }
    steps.push({
      id, kind, queue: queue as StepDef['queue'], after: [...(after as string[])], payload, capabilities: [...(capabilities as string[])],
      priority: num(s.priority, 0, -100, 100, `step ${id}: priority`),
      maxAttempts: num(s.maxAttempts, 3, 1, 20, `step ${id}: maxAttempts`),
      onFail, when,
    });
  }
  for (const s of steps) {
    for (const a of s.after) {
      if (a === s.id) throw new Error(`step ${s.id} cannot come after itself`);
      if (!ids.has(a)) throw new Error(`step ${s.id}: after names the unknown step "${a}"`);
    }
  }
  // cycles (Kahn): everything must be reachable from the steps that have no predecessor
  const indeg = new Map(steps.map((s) => [s.id, s.after.length]));
  const queue = steps.filter((s) => s.after.length === 0).map((s) => s.id);
  let seen = 0;
  while (queue.length) {
    const cur = queue.shift() as string;
    seen++;
    for (const s of steps) {
      if (s.after.includes(cur)) {
        const d = (indeg.get(s.id) as number) - 1;
        indeg.set(s.id, d);
        if (d === 0) queue.push(s.id);
      }
    }
  }
  if (seen !== steps.length) throw new Error('the steps contain a cycle');
  // `when` may only look at a step that is guaranteed to have finished first: a direct or transitive predecessor
  const upstream = (id: string, acc = new Set<string>()): Set<string> => {
    const st = steps.find((s) => s.id === id) as StepDef;
    for (const a of st.after) if (!acc.has(a)) { acc.add(a); upstream(a, acc); }
    return acc;
  };
  for (const s of steps) {
    if (s.when && !upstream(s.id).has(s.when.step)) throw new Error(`step ${s.id}: when.step "${s.when.step}" must be a step it comes after`);
  }
  return {
    name,
    enabled: raw.enabled === undefined ? true : raw.enabled === true,
    schedule,
    timezone,
    holdable: raw.holdable === undefined ? true : raw.holdable !== false,
    catchUpMinutes: num(raw.catchUpMinutes, 60, 0, 1440, 'catchUpMinutes'),
    maxRunMinutes: num(raw.maxRunMinutes, 480, 1, 10_080, 'maxRunMinutes'),
    steps,
  };
}

/** The value of app_settings 'pipelines' -> the pipelines that are valid and the problems of the ones that are not. */
export function parsePipelines(raw: unknown): ParsedPipelines {
  const out: ParsedPipelines = { pipelines: {}, errors: [] };
  if (raw === null || raw === undefined) return out;
  if (!isObj(raw) || !isObj(raw.pipelines)) {
    out.errors.push('app_settings "pipelines" must be { "version": 1, "pipelines": { <name>: <definition> } }');
    return out;
  }
  for (const [name, def] of Object.entries(raw.pipelines)) {
    try {
      out.pipelines[name] = parsePipeline(name, def);
    } catch (e) {
      out.errors.push(`pipeline ${name}: ${(e as Error).message}`);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------------------------
// planning: a pure function of the definition and the state of the steps, so it is tested without a database

export interface StepState {
  status: StepStatus;
  /** the job's result, when the step succeeded */
  result?: unknown;
}

export interface Plan {
  /** steps to mark skipped, with the reason */
  skip: Array<{ step: string; reason: string }>;
  /** steps whose job may be enqueued now */
  enqueue: string[];
  /** steps that are ready but held back by the demo hold */
  held: string[];
  /** the status the run has now, or null while something is still pending, queued or running */
  run: Exclude<RunStatus, 'running' | 'skipped'> | null;
}

const TERMINAL: ReadonlySet<StepStatus> = new Set(['succeeded', 'failed', 'skipped', 'cancelled']);
export const isTerminalStep = (s: StepStatus): boolean => TERMINAL.has(s);

/** Value at a dot path ("ok", "gate.fresh"), or undefined. */
export function valueAt(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (!isObj(cur) || !(k in cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function planRun(def: PipelineDef, states: Record<string, StepState>, held: boolean): Plan {
  const st: Record<string, StepState> = {};
  for (const s of def.steps) st[s.id] = { ...(states[s.id] ?? { status: 'pending' }) };
  const plan: Plan = { skip: [], enqueue: [], held: [], run: null };

  // skipping propagates down the graph, so repeat until nothing changes
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of def.steps) {
      if (st[s.id].status !== 'pending') continue;
      const deps = s.after.map((a) => ({ id: a, def: def.steps.find((x) => x.id === a) as StepDef, state: st[a] }));
      if (deps.some((d) => !isTerminalStep(d.state.status))) continue;
      const blocking = deps.find((d) => d.def.onFail !== 'continue' && (d.state.status === 'failed' || d.state.status === 'cancelled'));
      const skippedUp = deps.find((d) => d.def.onFail !== 'continue' && d.state.status === 'skipped');
      let reason: string | null = null;
      if (blocking) reason = `upstream_failed:${blocking.id}`;
      else if (skippedUp) reason = `upstream_skipped:${skippedUp.id}`;
      else if (s.when) {
        const up = st[s.when.step];
        const v = up && up.status === 'succeeded' ? valueAt(up.result, s.when.path) : undefined;
        const ok = 'equals' in s.when ? deepEqual(v, s.when.equals) : Boolean(v);
        if (!ok) reason = 'when_false';
      }
      if (reason) {
        st[s.id] = { status: 'skipped' };
        plan.skip.push({ step: s.id, reason });
        changed = true;
      }
    }
  }
  for (const s of def.steps) {
    if (st[s.id].status !== 'pending') continue;
    const ready = s.after.every((a) => isTerminalStep(st[a].status));
    if (!ready) continue;
    (held ? plan.held : plan.enqueue).push(s.id);
  }
  if (def.steps.every((s) => isTerminalStep(st[s.id].status))) {
    const all = def.steps.map((s) => st[s.id].status);
    plan.run = all.includes('failed') ? 'failed' : all.includes('cancelled') ? 'cancelled' : 'succeeded';
  }
  return plan;
}
