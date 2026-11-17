import { Injectable, Logger, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { OpsService } from '../ops/ops.service';
import { ModelsProbeService } from '../ops/models-probe.service';

const BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];
const MAX_ROUTES = 300;

const esc = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const labels = (l: Record<string, string | number>): string => {
  const parts = Object.entries(l).map(([k, v]) => `${k}="${esc(String(v))}"`);
  return parts.length ? `{${parts.join(',')}}` : '';
};

interface Hist {
  counts: number[];
  sum: number;
  count: number;
}

/**
 * Prometheus text exposition, written by hand (no dependency is added: package.json is the integrator's). Two families:
 *   - request counters and a latency histogram, observed by the request log middleware, labelled with the ROUTE TEMPLATE
 *     (`/api/dealers/:id`), never the URL, so a VIN or an id can never become a label and the number of series stays small;
 *   - gauges read from the same OpsService snapshot the overview uses (queue depth, oldest waiting job, live workers, serving
 *     snapshot age, backup age, readiness of the models service, audit rows written and failed), refreshed at scrape time and
 *     shared with other readers for OPS_CACHE_MS.
 */
@Injectable()
export class MetricsService {
  private readonly logger = new Logger('Metrics');
  private readonly requests = new Map<string, number>();
  private readonly hists = new Map<string, Hist>();
  private readonly routes = new Set<string>();
  private readonly startedAt = Date.now() / 1000;

  constructor(
    private readonly ops: OpsService,
    private readonly models: ModelsProbeService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  observe(method: string, route: string, status: number, seconds: number): void {
    let r = route;
    if (!this.routes.has(r)) {
      if (this.routes.size >= MAX_ROUTES) r = 'other';
      else this.routes.add(r);
    }
    const key = `${method}\u0000${r}\u0000${status}`;
    this.requests.set(key, (this.requests.get(key) ?? 0) + 1);
    const hk = `${method}\u0000${r}`;
    let h = this.hists.get(hk);
    if (!h) {
      h = { counts: new Array(BUCKETS.length).fill(0), sum: 0, count: 0 };
      this.hists.set(hk, h);
    }
    BUCKETS.forEach((b, i) => {
      if (seconds <= b) h!.counts[i]++;
    });
    h.sum += seconds;
    h.count++;
  }

  async render(): Promise<string> {
    const out: string[] = [];
    // rows: [labels, value] pairs (typed loosely because `.map` infers an array, not a tuple)
    const gauge = (name: string, help: string, rows: unknown[]): void => {
      out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
      for (const [l, v] of rows as Array<[Record<string, string | number>, number]>) if (Number.isFinite(v)) out.push(`${name}${labels(l)} ${v}`);
    };

    out.push('# HELP vc_http_requests_total HTTP requests handled, by method, route template and status.', '# TYPE vc_http_requests_total counter');
    for (const [k, n] of this.requests) {
      const [method, route, status] = k.split('\u0000');
      out.push(`vc_http_requests_total${labels({ method, route, status })} ${n}`);
    }
    out.push('# HELP vc_http_request_duration_seconds HTTP request duration, by method and route template.', '# TYPE vc_http_request_duration_seconds histogram');
    for (const [k, h] of this.hists) {
      const [method, route] = k.split('\u0000');
      BUCKETS.forEach((b, i) => out.push(`vc_http_request_duration_seconds_bucket${labels({ method, route, le: b })} ${h.counts[i]}`));
      out.push(`vc_http_request_duration_seconds_bucket${labels({ method, route, le: '+Inf' })} ${h.count}`);
      out.push(`vc_http_request_duration_seconds_sum${labels({ method, route })} ${h.sum}`);
      out.push(`vc_http_request_duration_seconds_count${labels({ method, route })} ${h.count}`);
    }

    const mem = process.memoryUsage();
    gauge('vc_process_start_time_seconds', 'Unix time the process started.', [[{}, this.startedAt]]);
    gauge('vc_process_resident_memory_bytes', 'Resident set size of this process.', [[{}, mem.rss]]);
    gauge('vc_nodejs_heap_used_bytes', 'V8 heap in use.', [[{}, mem.heapUsed]]);
    const a = this.audit?.stats;
    if (a) {
      out.push('# HELP vc_audit_rows_total Audit rows this process wrote, failed to write, or left out as repeats.', '# TYPE vc_audit_rows_total counter');
      out.push(`vc_audit_rows_total${labels({ result: 'written' })} ${a.written}`, `vc_audit_rows_total${labels({ result: 'failed' })} ${a.failed}`, `vc_audit_rows_total${labels({ result: 'suppressed' })} ${a.suppressed}`);
    }

    let snap;
    try {
      snap = await this.ops.snapshot();
    } catch (e) {
      this.logger.warn(`metrics: the platform snapshot could not be read: ${(e as Error).message}`);
      const m = await this.models.status().catch(() => null);
      gauge('vc_db_up', '1 when the database answered.', [[{}, 0]]);
      if (m) gauge('vc_models_ready', '1 when the Python models service is ready.', [[{}, m.ready ? 1 : 0]]);
      return `${out.join('\n')}\n`;
    }
    gauge('vc_db_up', '1 when the database answered.', [[{}, 1]]);
    gauge('vc_db_latency_seconds', 'Round trip of SELECT 1.', [[{}, snap.database.latency_ms / 1000]]);
    gauge('vc_models_ready', '1 when the Python models service is ready.', [[{}, snap.models.ready ? 1 : 0]]);
    const q = snap.queues.value ?? [];
    gauge('vc_jobs_queued', 'Jobs waiting and due, by queue.', q.map((r) => [{ queue: r.queue }, r.queued]));
    gauge('vc_jobs_running', 'Jobs running, by queue.', q.map((r) => [{ queue: r.queue }, r.running]));
    gauge('vc_jobs_failed_24h', 'Jobs that failed in the last 24 hours, by queue.', q.map((r) => [{ queue: r.queue }, r.failed_24h]));
    gauge('vc_jobs_oldest_pending_seconds', 'Age of the oldest waiting job, by queue (0 when none waits).', q.map((r) => [{ queue: r.queue }, r.oldest_pending_s ?? 0]));
    const w = snap.workers.value ?? [];
    gauge('vc_workers_alive', 'Workers with a heartbeat inside OPS_HEARTBEAT_ALIVE_S, by role.', [...new Set(w.map((x) => x.role ?? 'unknown'))].map((role) => [{ role }, w.filter((x) => x.state === 'alive' && (x.role ?? 'unknown') === role).length]));
    const s = snap.serving.value?.serving ?? null;
    if (s) {
      if (s.promoted_age_s !== null) gauge('vc_serving_snapshot_promoted_age_seconds', 'Seconds since the serving snapshot set was promoted.', [[{ snapshot_set_id: s.snapshot_set_id }, s.promoted_age_s]]);
      if (s.data_age_days !== null) gauge('vc_serving_snapshot_data_age_days', 'Age in days of the oldest data in the serving snapshot set.', [[{ snapshot_set_id: s.snapshot_set_id }, s.data_age_days]]);
    }
    if (snap.backup.age_s !== undefined) gauge('vc_backup_age_seconds', 'Age of the newest database backup.', [[{}, snap.backup.age_s]]);
    const steps = snap.nightly.value?.steps ?? [];
    gauge('vc_nightly_step_ok', '1 when the last run of a nightly step succeeded and is recent, 0 otherwise.', steps.map((st) => [{ kind: st.kind }, st.state === 'succeeded' && !st.stale ? 1 : 0]));
    gauge('vc_attention_items', 'Items in the overview that need a look, by severity.', (['warn', 'critical'] as const).map((sev) => [{ severity: sev }, snap.attention.filter((x) => x.severity === sev).length]));
    return `${out.join('\n')}\n`;
  }
}
