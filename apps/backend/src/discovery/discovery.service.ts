import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CopartLot } from '../entities/copart-lot.entity';
import { IaaiLot } from '../entities/iaai-lot.entity';
import { DiscoveryCandidate } from '../entities/discovery-candidate.entity';
import { RunsService } from '../runs/runs.service';
import { LeaderService } from '../common/leader.service';
import { SettingsService, SourcingCriteria } from '../settings/settings.service';

/** "1,234 mi" / "70,000 km" / "1 mi" → kilometres. */
function toKm(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(String(raw).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return /mi/i.test(raw) ? Math.round(n * 1.609) : Math.round(n);
}

/** "$ 12,500 USD" / "12500 USD" → number. */
function toUsd(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(String(raw).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

@Injectable()
export class DiscoveryService {
  private readonly logger = new Logger(DiscoveryService.name);
  private running = false;

  constructor(
    @InjectRepository(CopartLot) private copart: Repository<CopartLot>,
    @InjectRepository(IaaiLot) private iaai: Repository<IaaiLot>,
    @InjectRepository(DiscoveryCandidate) private candidates: Repository<DiscoveryCandidate>,
    private readonly settings: SettingsService,
    private readonly runs: RunsService,
    private readonly leader: LeaderService,
  ) {}

  /**
   * Continuously watch the auction inventories.
   * Runs hourly against everything we've imported/scraped from Copart and IAAI,
   * flagging lots that match the company's sourcing criteria.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async scheduledScan() {
    if (!this.leader.isScheduler) return;
    const criteria = await this.settings.get('sourcingCriteria');
    if (!criteria.enabled) return;
    this.logger.log('Scheduled discovery scan starting…');
    await this.scan();
  }

  private matches(
    c: SourcingCriteria,
    v: { year: number | null; make: string | null; damage: string | null; km: number | null; usd: number | null },
  ): { ok: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (c.makes.length) {
      const hit = c.makes.some((m) => (v.make ?? '').toUpperCase().includes(m.toUpperCase()));
      if (!hit) return { ok: false, reasons: [] };
      reasons.push(`make=${v.make}`);
    }
    if (c.yearFrom && (v.year ?? 0) < c.yearFrom) return { ok: false, reasons: [] };
    if (c.yearTo && (v.year ?? 9999) > c.yearTo) return { ok: false, reasons: [] };
    if (v.year) reasons.push(`year=${v.year}`);

    if (c.priceMaxUsd && v.usd != null && v.usd > c.priceMaxUsd) return { ok: false, reasons: [] };
    if (v.usd != null) reasons.push(`price=$${v.usd}`);

    if (c.odometerMaxKm && v.km != null && v.km > c.odometerMaxKm) return { ok: false, reasons: [] };
    if (v.km != null) reasons.push(`${v.km}km`);

    if (c.excludeDamage.length && v.damage) {
      const bad = c.excludeDamage.some((d) => v.damage!.toUpperCase().includes(d.toUpperCase()));
      if (bad) return { ok: false, reasons: [] };
    }
    return { ok: true, reasons };
  }

  /** Scan both inventories and upsert matching lots as candidates. */
  async scan() {
    if (this.running) return { started: false, message: 'A discovery scan is already running.' };
    this.running = true;
    const run = await this.runs.start('discovery_scan', null);
    const criteria = await this.settings.get('sourcingCriteria');
    let scanned = 0;
    let matched = 0;
    let created = 0;

    try {
      // ---- Copart ----
      const copartLots = await this.copart.find({ take: 20000 });
      for (const l of copartLots) {
        scanned++;
        const v = {
          year: l.year, make: l.make, damage: l.damage,
          km: toKm(l.odometer), usd: toUsd(l.currentBid ?? l.estRetailValue),
        };
        const m = this.matches(criteria, v);
        if (!m.ok) continue;
        matched++;
        if (await this.upsert('copart', l.lotNumber ?? l.vin, l.vin, v, m.reasons)) created++;
      }

      // ---- IAAI ----
      const iaaiLots = await this.iaai.find({ take: 20000 });
      for (const l of iaaiLots) {
        scanned++;
        const v = {
          year: l.year, make: l.make, damage: l.primaryDamage,
          km: toKm(l.odometer), usd: null,
        };
        const m = this.matches(criteria, v);
        if (!m.ok) continue;
        matched++;
        if (await this.upsert('iaai', l.stockNumber ?? l.vin, l.vin, v, m.reasons)) created++;
      }

      const details = { scanned, matched, created, criteria };
      await this.runs.finish(run, 'success', `${created} new candidate(s) from ${matched} matches`, details);
      return { started: true, ...details };
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err), { scanned, matched, created });
      throw err;
    } finally {
      this.running = false;
    }
  }

  /** Returns true when the candidate is new. */
  private async upsert(
    source: string, lotRef: string, vin: string,
    v: { year: number | null; make: string | null; model?: string | null; damage: string | null; km: number | null; usd: number | null },
    reasons: string[],
  ): Promise<boolean> {
    const existing = await this.candidates.findOneBy({ source, lotRef });
    const row = existing ?? this.candidates.create({ source, lotRef, vin, status: 'new' });
    row.vin = vin;
    row.year = v.year;
    row.make = v.make;
    row.damage = v.damage;
    row.odometerKm = v.km;
    row.priceUsd = v.usd;
    row.matchedOn = reasons;
    await this.candidates.save(row);
    return !existing;
  }

  async list(status = '', limit = 100) {
    const qb = this.candidates.createQueryBuilder('c').orderBy('c.found_at', 'DESC').take(limit);
    if (status) qb.where('c.status = :status', { status });
    const [items, total] = await qb.getManyAndCount();
    return { items, total };
  }

  async setStatus(id: number, status: string) {
    await this.candidates.update({ id }, { status });
    return { id, status };
  }

  async stats() {
    const byStatus = await this.candidates.query(
      `SELECT status, COUNT(*)::int AS count FROM discovery_candidates GROUP BY 1`);
    const bySource = await this.candidates.query(
      `SELECT source, COUNT(*)::int AS count FROM discovery_candidates GROUP BY 1`);
    return { total: await this.candidates.count(), byStatus, bySource };
  }
}
