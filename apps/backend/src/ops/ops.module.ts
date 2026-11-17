import { Module } from '@nestjs/common';
import { ModelsProbeService } from './models-probe.service';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';

/**
 * The ops read module. Self-registering: the integrator adds ONE import to app.module.ts,
 *
 *     import { OpsModule } from './ops/ops.module';       // and OpsModule in imports: [ ... ]
 *
 * Routes: GET /api/ops/overview (admin and above). Exports OpsService (the snapshot behind the overview, the platform health
 * check and /metrics) and ModelsProbeService (is the Python app ready). No new npm dependency; reads ops.* and models.* as the
 * API's own database role (vin_core).
 */
@Module({
  controllers: [OpsController],
  providers: [ModelsProbeService, OpsService],
  exports: [OpsService, ModelsProbeService],
})
export class OpsModule {}
