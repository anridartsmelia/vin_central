import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { CarfaxModule } from '../carfax/carfax.module';
import { DealersService } from '../dealers/dealers.service';
import { IntegrationsModule } from '../integrations/integrations.module';
import { MyautoModule } from '../myauto/myauto.module';
import { ProvenanceModule } from '../provenance/provenance.module';
import { RunsModule } from '../runs/runs.module';
import { SettingsModule } from '../settings/settings.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { ReportDealers } from './report-dealers';
import { ReportGateway } from './report-gateway';
import { ReportProviders } from './report-providers';
import { REPORT_PORT, REPORT_STORE, ReportRunner } from './report-runner';
import { ReportStore } from './report-store';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/**
 * The VIN report (docs/contracts/vin-report.md): POST/GET /api/reports, an in-process runner, table ops.vin_report
 * (platform-db/sql/ops/0200_vin_report.sql).
 *
 * Self-registering: the integrator adds ONE import to app.module.ts and ReportsModule to `imports`.
 *
 * Needs (all already in AppModule): TypeOrmModule.forRoot (DataSource), ConfigModule, ScheduleModule.forRoot (the daily purge),
 * the global GatewayModule (GatewayConfigService: route table and upstreams), the global AuditModule (AuditService), the global
 * guards. DealersService is provided here again (DealersModule does not export it; it needs only the DataSource and config).
 */
@Module({
  imports: [VehiclesModule, IntegrationsModule, ProvenanceModule, SettingsModule, CarfaxModule, AiModule, MyautoModule, RunsModule],
  controllers: [ReportsController],
  providers: [
    ReportGateway,
    ReportDealers,
    DealersService,
    ReportStore,
    ReportProviders,
    { provide: REPORT_STORE, useExisting: ReportStore },
    { provide: REPORT_PORT, useExisting: ReportProviders },
    ReportRunner,
    ReportsService,
  ],
  exports: [ReportsService],
})
export class ReportsModule {}
