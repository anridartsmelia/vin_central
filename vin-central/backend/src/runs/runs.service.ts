import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  CollectionRun,
  RunSource,
  RunStatus,
} from '../entities/collection-run.entity';

@Injectable()
export class RunsService {
  constructor(
    @InjectRepository(CollectionRun) private runs: Repository<CollectionRun>,
  ) {}

  async start(source: RunSource, vin?: string | null): Promise<CollectionRun> {
    return this.runs.save(
      this.runs.create({ source, vin: vin ?? null, status: 'running' }),
    );
  }

  async finish(
    run: CollectionRun,
    status: RunStatus,
    message?: string,
    details?: Record<string, unknown>,
  ): Promise<CollectionRun> {
    run.status = status;
    run.message = message ?? null;
    run.details = details ?? null;
    run.finishedAt = new Date();
    return this.runs.save(run);
  }

  list(limit = 50, vin?: string) {
    return this.runs.find({
      where: vin ? { vin: vin.trim().toUpperCase() } : {},
      order: { startedAt: 'DESC' },
      take: limit,
    });
  }
}
