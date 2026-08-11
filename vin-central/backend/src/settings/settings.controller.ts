import { Body, Controller, Get, Patch } from '@nestjs/common';
import { SettingsService, SpendCap, SourcingCriteria } from './settings.service';
import { Roles } from '../auth/decorators';

@Controller('settings')
@Roles('superadmin', 'admin')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  all() {
    return this.settings.all();
  }

  /** GET /api/settings/spend — cap, spend so far, remaining, per-source. */
  @Get('spend')
  async spend() {
    return { ...(await this.settings.spendStatus()), daily: await this.settings.dailySpend() };
  }

  @Patch('spend-cap')
  setCap(@Body() body: Partial<SpendCap>) {
    return this.settings.set('spendCap', body);
  }

  @Patch('sourcing-criteria')
  setCriteria(@Body() body: Partial<SourcingCriteria>) {
    return this.settings.set('sourcingCriteria', body);
  }
}
