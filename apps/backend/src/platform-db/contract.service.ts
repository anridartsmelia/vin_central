import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MigrationsService } from './migrations.service';

/**
 * Contract versions this build of the API needs (rows of ops.contract, written by the last migration of each domain).
 * Raise a number here in the same change that raises it in the SQL.
 */
export const REQUIRED_CONTRACTS: Readonly<Record<string, number>> = Object.freeze({ ops: 2, models: 2 });

export class ContractError extends Error {}

/**
 * "Services assert the contract version they need in ops.contract at boot". On application bootstrap the API reads
 * ops.contract and refuses to start when a needed domain is missing or older. CONTRACT_ENFORCE=false turns the failure into an
 * error log line (an emergency switch for a rollback; not for normal use).
 */
@Injectable()
export class ContractService implements OnApplicationBootstrap {
  private readonly logger = new Logger('PlatformDb');
  versions: Record<string, number> = {};

  // MigrationsService is injected to guarantee the order: migrations (when enabled) finish before the contract is read.
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly migrations: MigrationsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    void this.migrations;
    try {
      await this.assert(REQUIRED_CONTRACTS);
      this.logger.log(`contract ok: ${Object.entries(this.versions).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    } catch (e) {
      if (this.config.get<string>('CONTRACT_ENFORCE', 'true') === 'false') {
        this.logger.error(`contract check failed but CONTRACT_ENFORCE=false: ${(e as Error).message}`);
        return;
      }
      throw e;
    }
  }

  /** Throws ContractError when a required contract is absent or lower than needed. */
  async assert(required: Readonly<Record<string, number>>): Promise<void> {
    const names = Object.keys(required);
    let rows: Array<{ name: string; version: number }>;
    try {
      rows = await this.dataSource.query('SELECT name, version FROM ops.contract WHERE name = ANY ($1)', [names]);
    } catch (e) {
      throw new ContractError(
        `cannot read ops.contract (${(e as Error).message}). The database has not been bootstrapped or migrated for the platform: run deploy/db/bootstrap, then the platform-db runner (DB_MIGRATE=true on one instance).`,
      );
    }
    const seen: Record<string, number> = Object.fromEntries(rows.map((r) => [r.name, Number(r.version)]));
    this.versions = { ...this.versions, ...seen };
    const problems = names.filter((n) => (seen[n] ?? 0) < required[n]).map((n) => `${n}: need ${required[n]}, database has ${seen[n] ?? 'none'}`);
    if (problems.length) throw new ContractError(`database contract too old: ${problems.join('; ')}`);
  }
}
