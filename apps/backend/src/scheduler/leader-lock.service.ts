import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hostname } from 'os';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { LeaderService } from '../common/leader.service';

/**
 * Which API replica is THE scheduler.
 *
 * One session-level advisory lock, `pg_try_advisory_lock(hashtextextended('vin-platform:scheduler-leader', 0))`, held on a
 * connection of its own. Whoever holds it runs the scheduled work (scrape schedule dispatch, lease reaper, pipelines,
 * retention, discovery scan, AI sweep); everybody else only serves requests. The database releases the lock the moment that
 * connection ends, so a crashed or killed leader is replaced by the next replica within one poll (LEADER_POLL_MS, 5 s).
 *
 * This is what makes a multi-replica release safe even though the cai chart defaults SCHEDULER_ENABLED to true: with the lock
 * every replica may have the scheduler enabled and exactly one runs it. SCHEDULER_ENABLED=false still means "never on this one".
 *
 * Bridge to the older code. LeaderService.isScheduler (common/, the flag the discovery scan, the gathering recovery and the
 * scrape dispatch ask) is a constant computed from SCHEDULER_ENABLED. Installing this module turns it into a live answer:
 *   not enabled                 false
 *   enabled, no election yet    true  (the old behaviour: the boot-time recovery of the gathering service runs once per instance)
 *   enabled, election done      true only on the leader
 * SCHEDULER_LEADER_LOCK=false switches the lock off (single instance, local development): isLeader is then SCHEDULER_ENABLED.
 *
 * Split brain. If the leader's connection is cut by the network without the server noticing, the database may hand the lock to
 * another replica while the first still believes it leads, until its next health query fails (at most LEADER_POLL_MS plus the
 * query timeout). Everything the leader does is idempotent or unique-keyed (scheduled pipeline slots, live dedupe keys, the
 * reaper's row locks), so the overlap is harmless, not invisible.
 */
export const LEADER_LOCK_KEY_SQL = "hashtextextended('vin-platform:scheduler-leader', 0)";

type PgClient = {
  connect(): Promise<void>;
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
  end(): Promise<void>;
  on(event: string, cb: (...args: any[]) => void): unknown;
};

@Injectable()
export class LeaderLockService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('SchedulerLeader');
  readonly instanceId = `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`;
  /** SCHEDULER_ENABLED: false means this instance never schedules. */
  readonly enabled: boolean;
  readonly lockEnabled: boolean;
  private readonly pollMs: number;
  private client: PgClient | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private stopped = false;
  private leader = false;
  private electionDone = false;
  private since: Date | null = null;
  private readonly listeners = new Set<(event: 'acquired' | 'lost' | 'done') => void>();

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly legacy: LeaderService,
  ) {
    this.enabled = config.get<string>('SCHEDULER_ENABLED', 'true') !== 'false';
    this.lockEnabled = config.get<string>('SCHEDULER_LEADER_LOCK', 'true') !== 'false';
    this.pollMs = Math.max(500, Number(config.get('LEADER_POLL_MS', 5000)) || 5000);
  }

  /** True while this instance holds the lock (or, with the lock switched off, while the scheduler is enabled). */
  get isLeader(): boolean {
    if (!this.enabled) return false;
    if (!this.lockEnabled) return true;
    return this.leader;
  }

  get leaderSince(): Date | null {
    return this.since;
  }

  /** Called with 'acquired' when this instance becomes the leader, 'lost' when it stops being it, 'done' after each notification of a finished job. */
  onChange(cb: (event: 'acquired' | 'lost' | 'done') => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(event: 'acquired' | 'lost' | 'done'): void {
    for (const cb of this.listeners) {
      try {
        cb(event);
      } catch (e) {
        this.logger.error(`leader listener failed: ${(e as Error).message}`);
      }
    }
  }

  /** Make the old flag live (see the class comment). */
  onModuleInit(): void {
    const self = this;
    Object.defineProperty(this.legacy, 'isScheduler', {
      configurable: true,
      enumerable: true,
      get(): boolean {
        if (!self.enabled) return false;
        if (!self.lockEnabled) return true;
        return self.electionDone ? self.leader : true;
      },
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) {
      this.logger.log('SCHEDULER_ENABLED=false: this instance never takes the scheduler lock');
      return;
    }
    if (!this.lockEnabled) {
      this.logger.warn('SCHEDULER_LEADER_LOCK=false: no election, this instance schedules because SCHEDULER_ENABLED is on (single instance only)');
      this.electionDone = true;
      this.leader = true;
      this.since = new Date();
      return;
    }
    // First attempt inline so the answer is known when the application is up; a failure is retried by the poll.
    await this.poll();
    this.timer = setInterval(() => void this.poll(), this.pollMs);
    this.timer.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.dropConnection(true);
  }

  private connectionString(): string | undefined {
    const url = this.config.get<string>('DATABASE_URL');
    if (url) return url;
    const o = this.dataSource.options as unknown as { url?: string };
    return o.url;
  }

  private async newClient(): Promise<PgClient> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Client } = require('pg');
    const cs = this.connectionString();
    const opts: Record<string, unknown> = cs ? { connectionString: cs } : {};
    if (!cs) {
      const o = this.dataSource.options as unknown as { host?: string; port?: number; username?: string; password?: string; database?: string };
      Object.assign(opts, { host: o.host, port: o.port, user: o.username, password: o.password, database: o.database });
    }
    const c: PgClient = new Client({
      ...opts,
      application_name: 'vin-scheduler-leader',
      keepAlive: true,
      connectionTimeoutMillis: 5000,
      query_timeout: 5000,
    });
    c.on('error', (e: Error) => {
      this.logger.warn(`leader connection error: ${e.message}`);
      void this.dropConnection(false);
    });
    c.on('end', () => {
      if (this.client === c) void this.dropConnection(false);
    });
    c.on('notification', (m: { channel?: string }) => {
      if (m?.channel === 'ops_job_done') this.emit('done');
    });
    await c.connect();
    return c;
  }

  private async dropConnection(release: boolean): Promise<void> {
    const c = this.client;
    this.client = null;
    const was = this.leader;
    this.leader = false;
    if (c) {
      try {
        if (release) await c.query(`SELECT pg_advisory_unlock(${LEADER_LOCK_KEY_SQL})`);
      } catch {
        /* the connection is going away; the server drops the lock with it */
      }
      try {
        await c.end();
      } catch {
        /* already closed */
      }
    }
    if (was) {
      this.since = null;
      this.logger.warn(`instance ${this.instanceId} is no longer the scheduler leader`);
      this.emit('lost');
    }
  }

  /** One election step: connect if needed, take the lock if free, otherwise prove the connection is alive. */
  async poll(): Promise<void> {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      if (!this.client) this.client = await this.newClient();
      if (!this.leader) {
        const r = await this.client.query(`SELECT pg_try_advisory_lock(${LEADER_LOCK_KEY_SQL}) AS ok`);
        this.electionDone = true;
        if (r.rows[0]?.ok === true) {
          this.leader = true;
          this.since = new Date();
          await this.client.query('LISTEN ops_job_done');
          this.logger.log(`instance ${this.instanceId} is now the scheduler leader`);
          this.emit('acquired');
        }
      } else {
        // The lock lives and dies with this connection: a failing query means it may already be gone.
        await this.client.query('SELECT 1');
      }
    } catch (e) {
      this.electionDone = true;
      this.logger.warn(`leader election step failed: ${(e as Error).message}`);
      await this.dropConnection(false);
    } finally {
      this.busy = false;
    }
  }
}
