import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditEntry, AuditService } from '../audit/audit.service';
import { CarfaxService } from '../carfax/carfax.service';
import { collectStatus } from '../common/demo-paid-off';
import { DealersService } from '../dealers/dealers.service';
import { AiAssessment } from '../entities/ai-assessment.entity';
import { ApiAuctionsRecord } from '../entities/apiauctions-record.entity';
import { AutohelperbotRecord } from '../entities/autohelperbot-record.entity';
import { CarfaxReport } from '../entities/carfax-report.entity';
import { NhtsaDecode } from '../entities/nhtsa-decode.entity';
import { Vehicle } from '../entities/vehicle.entity';
import { ApiAuctionsService } from '../integrations/apiauctions.service';
import { NhtsaService } from '../integrations/nhtsa.service';
import { MyautoService } from '../myauto/myauto.service';
import { mapApiAuctions, mapNhtsa } from '../provenance/mappers';
import { ProvenanceService } from '../provenance/provenance.service';
import { RunsService } from '../runs/runs.service';
import { SettingsService } from '../settings/settings.service';
import { VehiclesService } from '../vehicles/vehicles.service';
import { AiAssessmentService } from '../ai/assessment.service';
import { ReportDealers } from './report-dealers';
import { GatewayAnswer, ReportActor, ReportGateway } from './report-gateway';

/**
 * Everything a report reads or calls, behind one port so the unit tests can stub every provider at the client boundary
 * (APIAuctions, CarFax, Anthropic, the gateway) and assert that nothing is paid for without refresh + confirm.
 *
 * The three PAID methods are apiauctionsCollect, carfaxCollect and aiStart. Each is called by the runner only after
 * collectStatus/isConfigured, the role check and assertWithinCap; each books its own cost through the existing service
 * (recordSpend), the report never books spend itself.
 */
export interface ReportPort {
  collectStatus(): { apiauctions: boolean; carfax: boolean; autohelperbot: boolean; ai: boolean; demo_paid_off: boolean };
  vehicle(vin: string): Promise<any | null>;
  /** True when this platform holds auction data for the VIN (a short legacy VIN may then run a report). */
  legacyVinHeld?(vin: string): Promise<boolean>;
  runs(vin: string): Promise<any[]>;
  nhtsaStored(vin: string): Promise<NhtsaDecode | null>;
  /** FREE: the NHTSA vPIC decode, stored and ingested exactly as a per-VIN collection does. */
  nhtsaDecode(vin: string): Promise<NhtsaDecode>;
  apiauctionsStored(vin: string): Promise<ApiAuctionsRecord | null>;
  /** PAID (~1 cent): one APIAuctions lookup, stored, ingested, booked. */
  apiauctionsCollect(vin: string, email: string): Promise<void>;
  carfaxStored(vin: string): Promise<{ success: CarfaxReport | null; last: CarfaxReport | null }>;
  /** PAID (~$1): one CarFax report (force), stored, booked by CarfaxService. */
  carfaxCollect(vin: string, email: string): Promise<void>;
  ahbStored(vin: string): Promise<AutohelperbotRecord | null>;
  aiConfigured(): boolean;
  aiLatest(vin: string): Promise<AiAssessment | null>;
  /** PAID (~30 cents est., metered): starts an assessment; AiAssessmentService checks readiness and books the measured cost. */
  aiStart(vin: string, email: string): Promise<{ id: number; status: string }>;
  aiGet(id: number): Promise<AiAssessment | null>;
  /** Newest fetched_at among the facts an assessment reads. */
  newestFactAt(vin: string): Promise<Date | null>;
  assertWithinCap(source: string, email: string): Promise<void>;
  /** Cents booked in spend_events for this VIN, user and source since `since` (what a paid step can attribute to itself). */
  spendCents(vin: string, email: string, since: Date, source: string): Promise<number>;
  spendRemainingUsd(email: string): Promise<number | null>;
  gateway(routeId: string, params: Record<string, string | number | boolean | null | undefined>, actor: ReportActor, signal?: AbortSignal): Promise<GatewayAnswer>;
  mayCallGateway(routeId: string, role: string): boolean;
  dealerUnit(unit: string): Promise<any>;
  buyersForUnit(unit: string, limit: number): Promise<any>;
  lotsForVin(vin: string): Promise<any>;
  myautoListings(make: string, model: string): Promise<any[]>;
  audit(entries: AuditEntry[]): Promise<void>;
}

@Injectable()
export class ReportProviders implements ReportPort {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly vehicles: VehiclesService,
    private readonly runsSvc: RunsService,
    private readonly nhtsa: NhtsaService,
    private readonly apiAuctions: ApiAuctionsService,
    private readonly provenance: ProvenanceService,
    private readonly settings: SettingsService,
    private readonly carfax: CarfaxService,
    private readonly ai: AiAssessmentService,
    private readonly myauto: MyautoService,
    private readonly dealers: DealersService,
    private readonly reportDealers: ReportDealers,
    private readonly gw: ReportGateway,
    private readonly auditSvc: AuditService,
  ) {}

  collectStatus() {
    return collectStatus();
  }

  vehicle(vin: string) {
    return this.vehicles.getByVin(vin);
  }

  async legacyVinHeld(vin: string): Promise<boolean> {
    // A bare vehicles row is not enough: earlier report runs and NHTSA decodes wrote rows for typos. Real auction data is.
    const [r] = await this.db.query(
      `SELECT (EXISTS (SELECT 1 FROM copart_lots WHERE vin = $1)
            OR EXISTS (SELECT 1 FROM iaai_lots WHERE vin = $1)
            OR EXISTS (SELECT 1 FROM apiauctions_records WHERE vin = $1)) AS held`,
      [vin],
    );
    return !!r?.held;
  }

  async runs(vin: string) {
    return (await this.runsSvc.list(20, vin)) as any[];
  }

  nhtsaStored(vin: string) {
    return this.db.getRepository(NhtsaDecode).findOne({ where: { vin }, order: { fetchedAt: 'DESC' } });
  }

  async nhtsaDecode(vin: string): Promise<NhtsaDecode> {
    const repo = this.db.getRepository(NhtsaDecode);
    await this.provenance.ensureVehicle(vin);
    const veh = await this.db.getRepository(Vehicle).findOneBy({ vin });
    const decode = await this.nhtsa.decodeVin(vin, veh?.year ?? undefined);
    const r = (decode.result ?? {}) as Record<string, unknown>;
    const rec = await repo.save(
      repo.create({
        vin,
        errorCode: decode.errorCode,
        bodyClass: (r.BodyClass as string) ?? null,
        displacementL: (r.DisplacementL as string) ?? null,
        driveType: (r.DriveType as string) ?? null,
        fuelType: (r.FuelTypePrimary as string) ?? null,
        plantCountry: (r.PlantCountry as string) ?? null,
        raw: r,
      }),
    );
    await this.provenance.ingest(vin, 'nhtsa', rec.id, mapNhtsa(r));
    return rec;
  }

  apiauctionsStored(vin: string) {
    return this.db.getRepository(ApiAuctionsRecord).findOne({ where: { vin }, order: { fetchedAt: 'DESC' } });
  }

  /** The same steps as the apiauctions step of CollectionService.collectVin (that file is not edited by this package). */
  async apiauctionsCollect(vin: string, email: string): Promise<void> {
    const repo = this.db.getRepository(ApiAuctionsRecord);
    await this.settings.assertWithinCap('apiauctions', email);
    await this.provenance.ensureVehicle(vin);
    const res = await this.apiAuctions.getCarByVin(vin);
    const first: any = res.result?.[0] ?? null;
    const bid = first?.active_bidding?.[0]?.current_bid ?? null;
    const rec = await repo.save(
      repo.create({
        vin,
        auctionName: first?.auction_name ?? null,
        lotNumber: first?.lot_number != null ? String(first.lot_number) : null,
        currentBid: typeof bid === 'number' ? bid : null,
        recordCount: res.result?.length ?? 0,
        photoCount: first?.car_photo?.photo?.length ?? 0,
        raw: res.result,
      }),
    );
    await this.provenance.ingest(vin, 'apiauctions', rec.id, mapApiAuctions(res.result as any[]));
    await this.settings.recordSpend('apiauctions', vin, undefined, email);
  }

  async carfaxStored(vin: string) {
    const repo = this.db.getRepository(CarfaxReport);
    const [success, last] = await Promise.all([
      repo.findOne({ where: { vin, status: 'Success' }, order: { fetchedAt: 'DESC' } }),
      repo.findOne({ where: { vin }, order: { fetchedAt: 'DESC' } }),
    ]);
    return { success, last };
  }

  async carfaxCollect(vin: string, email: string): Promise<void> {
    await this.carfax.collect(vin, true, email);
  }

  ahbStored(vin: string) {
    return this.db.getRepository(AutohelperbotRecord).findOne({ where: { vin }, order: { fetchedAt: 'DESC' } });
  }

  aiConfigured() {
    return this.ai.isConfigured();
  }

  aiLatest(vin: string) {
    return this.ai.latestFor(vin);
  }

  async aiStart(vin: string, email: string) {
    const row = await this.ai.start(vin, email);
    return { id: row.id, status: row.status };
  }

  aiGet(id: number) {
    return this.ai.get(id);
  }

  async newestFactAt(vin: string): Promise<Date | null> {
    const [r] = await this.db.query(
      `SELECT greatest(
         (SELECT max(fetched_at) FROM apiauctions_records WHERE vin = $1),
         (SELECT max(fetched_at) FROM carfax_reports WHERE vin = $1),
         (SELECT max(fetched_at) FROM nhtsa_decodes WHERE vin = $1),
         (SELECT max(fetched_at) FROM autohelperbot_records WHERE vin = $1)) AS at`,
      [vin],
    );
    return r?.at ? new Date(r.at) : null;
  }

  assertWithinCap(source: string, email: string) {
    return this.settings.assertWithinCap(source, email);
  }

  async spendCents(vin: string, email: string, since: Date, source: string): Promise<number> {
    const [r] = await this.db.query(
      `SELECT COALESCE(SUM(cost_cents), 0)::int AS c FROM spend_events
        WHERE vin = $1 AND user_email = $2 AND created_at >= $3 AND source = $4`,
      [vin, email, since, source],
    );
    return Number(r?.c ?? 0);
  }

  async spendRemainingUsd(email: string): Promise<number | null> {
    const cap = await this.settings.get('spendCap');
    if (!cap.enabled) return null;
    const out: number[] = [];
    if (cap.monthlyUsd) {
      const { totalCents } = await this.settings.spendThisMonth();
      out.push(Math.max(0, cap.monthlyUsd * 100 - totalCents) / 100);
    }
    if (cap.perUserMonthlyUsd) {
      const mine = await this.settings.spentByUserThisMonth(email);
      out.push(Math.max(0, cap.perUserMonthlyUsd * 100 - mine) / 100);
    }
    return out.length ? Math.min(...out) : null;
  }

  gateway(routeId: string, params: Record<string, string | number | boolean | null | undefined>, actor: ReportActor, signal?: AbortSignal) {
    return this.gw.call(routeId, params, actor, signal);
  }

  mayCallGateway(routeId: string, role: string) {
    return this.gw.mayCall(routeId, role);
  }

  dealerUnit(unit: string) {
    return this.dealers.unit(unit);
  }

  buyersForUnit(unit: string, limit: number) {
    return this.reportDealers.buyersForUnit(unit, limit);
  }

  lotsForVin(vin: string) {
    return this.reportDealers.lotsForVin(vin);
  }

  async myautoListings(make: string, model: string): Promise<any[]> {
    const r = await this.myauto.list(`${model}`, 1, 100);
    const mk = make.trim().toUpperCase();
    return (r.items ?? []).filter((x: any) => !mk || String(x.make ?? '').toUpperCase() === mk);
  }

  async audit(entries: AuditEntry[]): Promise<void> {
    if (entries.length) await this.auditSvc.recordMany(entries);
  }
}
