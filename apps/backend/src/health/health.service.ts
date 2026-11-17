import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import * as path from 'path';
import { DataSource } from 'typeorm';
import { GatewayService } from '../gateway/gateway.service';
import { ModelsProbeService, ModelsStatus } from '../ops/models-probe.service';
import { Attention, OpsService, OpsSnapshot } from '../ops/ops.service';
import { REQUIRED_CONTRACTS } from '../platform-db/contract.service';
import { migrationStatus } from '../platform-db/migrator';

export interface ReadyBody {
  /** ok: everything; degraded: the database and migrations are fine but a dependency (the models service) is not; unavailable: do not route traffic here. */
  status: 'ok' | 'degraded' | 'unavailable';
  db: boolean;
  migrations: boolean;
  models: boolean;
}

export interface MigrationsState {
  current: boolean;
  reason?: string;
  applied?: number;
  pending?: string[];
  drift?: string[];
  /** In the database but not in this build: a newer release has run (normal during a rollback; not a failure). */
  newer_in_database?: string[];
  contracts?: Record<string, { need: number; have: number | null }>;
}

export interface PlatformHealth {
  status: 'ok' | 'degraded' | 'down';
  generated_at: string;
  checks: Array<{ name: string; ok: boolean; severity: 'critical' | 'warn' | 'info'; detail: string }>;
  /** Readiness as the probe sees it, and whether a models outage makes the backend unready (HEALTH_READY_REQUIRES_MODELS). */
  ready: ReadyBody & { models_required: boolean };
  migrations: MigrationsState;
  scheduler_enabled: boolean;
  overview: Omit<OpsSnapshot, 'attention'>;
  attention: Attention[];
  /** What the gateway knows: the route table in force (which upstream answers which family), its upstreams, counters. null: no gateway in this process. */
  gateway: Awaited<ReturnType<GatewayService['status']>> | null;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });

/**
 * The checks behind /api/health/ready (public, booleans only) and /api/health/platform (admin, the detail).
 *
 * READINESS AND THE MODELS SERVICE. The plan text says `ready` answers 503 when the Python app is down. Taken literally, a
 * Python restart (which the design expects, it loads an 8 GB store) would take every backend pod out of the Kubernetes Service
 * and with it the Nest-native pages that are built to survive that restart. the deployment plan for DevOps therefore says
 * `ready` covers the database and the migrations only. This is that default: models are REPORTED in the body (`models`,
 * `status: degraded`) and decide the HTTP status only when HEALTH_READY_REQUIRES_MODELS=true (the literal plan reading, used by
 * the verification and available to an operator who wants it).
 */
@Injectable()
export class HealthService {
  private readonly logger = new Logger('Health');
  readonly requireModels: boolean;
  /** HEALTH_READY_REQUIRES_MIGRATIONS (default true): an emergency valve for a rollback onto a database this build does not match. */
  readonly requireMigrations: boolean;
  private readonly schedulerEnabled: boolean;
  private dbCache: { at: number; ok: boolean } | null = null;
  private migCache: { at: number; value: MigrationsState } | null = null;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    config: ConfigService,
    private readonly ops: OpsService,
    private readonly models: ModelsProbeService,
    @Optional() private readonly gateway?: GatewayService,
  ) {
    this.requireModels = (config.get<string>('HEALTH_READY_REQUIRES_MODELS') ?? 'false').trim().toLowerCase() === 'true';
    this.requireMigrations = (config.get<string>('HEALTH_READY_REQUIRES_MIGRATIONS') ?? 'true').trim().toLowerCase() !== 'false';
    this.schedulerEnabled = (config.get<string>('SCHEDULER_ENABLED') ?? 'true').trim().toLowerCase() !== 'false';
  }

  async dbUp(): Promise<boolean> {
    const now = Date.now();
    if (this.dbCache && now - this.dbCache.at < 2000) return this.dbCache.ok;
    let ok = false;
    try {
      await withTimeout(this.db.query('SELECT 1'), 2000);
      ok = true;
    } catch {
      ok = false;
    }
    this.dbCache = { at: Date.now(), ok };
    return ok;
  }

  async migrations(): Promise<MigrationsState> {
    const now = Date.now();
    if (this.migCache && now - this.migCache.at < 15_000) return this.migCache.value;
    let value: MigrationsState;
    try {
      const client = {
        query: async (text: string, values?: unknown[]) => {
          const rows = (await this.db.query(text, values as unknown[] | undefined)) as unknown[];
          return { rows: rows as never[], rowCount: Array.isArray(rows) ? rows.length : null };
        },
      };
      const status = await migrationStatus(client, path.join(__dirname, '..', 'platform-db', 'sql'));
      const pending = status.filter((s) => s.state === 'pending').map((s) => `${s.schema}/${s.id}`);
      const drift = status.filter((s) => s.state === 'drift').map((s) => `${s.schema}/${s.id}`);
      const newer = status.filter((s) => s.state === 'missing-file').map((s) => `${s.schema}/${s.id}`);
      const rows = (await this.db.query('SELECT name, version FROM ops.contract WHERE name = ANY ($1)', [Object.keys(REQUIRED_CONTRACTS)])) as Array<{ name: string; version: number }>;
      const have = new Map(rows.map((r) => [r.name, Number(r.version)]));
      const contracts: Record<string, { need: number; have: number | null }> = {};
      let contractsOk = true;
      for (const [name, need] of Object.entries(REQUIRED_CONTRACTS)) {
        const h = have.get(name) ?? null;
        contracts[name] = { need, have: h };
        if (h === null || h < need) contractsOk = false;
      }
      value = {
        current: pending.length === 0 && drift.length === 0 && contractsOk,
        applied: status.filter((s) => s.state === 'applied').length,
        pending,
        drift,
        newer_in_database: newer,
        contracts,
      };
    } catch (e) {
      this.logger.warn(`migration state could not be read: ${(e as Error).message}`);
      value = { current: false, reason: 'the migration ledger or the migration files could not be read' };
    }
    this.migCache = { at: Date.now(), value };
    return value;
  }

  /** The probe answer: what Kubernetes (or the reverse proxy) asks every few seconds. Cheap: every part is cached for seconds. */
  async ready(): Promise<{ httpStatus: number; body: ReadyBody }> {
    const db = await this.dbUp();
    const migrations = db ? (await this.migrations()).current : false;
    const models = (await this.models.status()).ready;
    const migrationsBlock = this.requireMigrations && !migrations;
    const serve = db && !migrationsBlock && (!this.requireModels || models);
    const status: ReadyBody['status'] = !db || migrationsBlock ? 'unavailable' : migrations && models ? 'ok' : 'degraded';
    return { httpStatus: serve ? 200 : 503, body: { status, db, migrations, models } };
  }

  /** The detail an operator needs. Throws (503 db_unavailable through the filter) when the database cannot be read at all. */
  async platform(): Promise<PlatformHealth> {
    const snap = await this.ops.snapshot();
    const mig = await this.migrations();
    const models: ModelsStatus = snap.models;
    const { attention, ...overview } = snap;
    const checks: PlatformHealth['checks'] = [
      { name: 'database', ok: snap.database.ok, severity: 'critical', detail: `answered in ${snap.database.latency_ms} ms` },
      {
        name: 'migrations',
        ok: mig.current,
        severity: 'critical',
        detail: mig.current
          ? `${mig.applied} applied, contracts ${Object.entries(mig.contracts ?? {}).map(([k, v]) => `${k}=${v.have}`).join(' ')}`
          : (mig.reason ?? `pending: ${(mig.pending ?? []).join(', ') || 'none'}; drift: ${(mig.drift ?? []).join(', ') || 'none'}`),
      },
      {
        name: 'models',
        ok: models.ready,
        severity: 'warn',
        detail: models.configured ? (models.ready ? `ready (${models.state ?? 'ready'}, generation ${models.store_generation ?? '-'})` : `${models.reachable ? 'not ready' : 'not reachable'}: ${models.reason ?? '-'}`) : 'MODELS_URL is not set',
      },
      ...attention.map((a) => ({ name: a.code, ok: false, severity: a.severity as 'critical' | 'warn', detail: a.message })),
    ];
    let gateway: PlatformHealth['gateway'] = null;
    if (this.gateway) {
      try {
        gateway = await withTimeout(this.gateway.status(), 3000);
        checks.push({
          name: 'gateway_table',
          ok: !gateway.table.error,
          severity: 'warn',
          detail: gateway.table.error ? `the last edit of the route table was refused: ${gateway.table.error}` : `route table in force: ${gateway.rules.map((r) => `${r.match}->${r.to}`).join(', ')}`,
        });
      } catch (e) {
        checks.push({ name: 'gateway_table', ok: false, severity: 'warn', detail: `gateway status unavailable: ${(e as Error).message}` });
      }
    }
    // down = this backend cannot do its own job (database, migrations); degraded = something around it needs attention.
    const down = checks.some((c) => !c.ok && (c.name === 'database' || c.name === 'migrations'));
    const degraded = checks.some((c) => !c.ok);
    const ready = await this.ready();
    return {
      status: down ? 'down' : degraded ? 'degraded' : 'ok',
      generated_at: new Date().toISOString(),
      checks,
      ready: { ...ready.body, models_required: this.requireModels },
      migrations: mig,
      scheduler_enabled: this.schedulerEnabled,
      overview,
      attention,
      gateway,
    };
  }
}
