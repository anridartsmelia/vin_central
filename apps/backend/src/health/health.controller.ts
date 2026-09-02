import { Controller, Get } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Public } from '../auth/decorators';

/** Kubernetes probes. Public by design — no auth, no data exposure. */
@Controller('health')
export class HealthController {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Liveness: the process is up. */
  @Public()
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: the DB is reachable — safe to route traffic. */
  @Public()
  @Get('ready')
  async ready() {
    await this.db.query('SELECT 1');
    return { status: 'ok', db: 'up' };
  }
}
