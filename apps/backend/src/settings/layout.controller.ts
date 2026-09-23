import { Body, Controller, Get, Patch } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { SettingsService, UiModules } from './settings.service';

/**
 * The interface layout: which modules appear, in what order, open or folded.
 *
 * Deliberately its own controller rather than another route on
 * `SettingsController`. That one is `@Roles('superadmin', 'admin')` at the
 * class level, and this is the one setting *every* signed-in person has to be
 * able to read — an expert who cannot fetch the layout gets no report at all.
 * Splitting it makes the asymmetry visible instead of hiding it behind an
 * empty `@Roles()` on one method.
 */
@Controller('layout')
export class LayoutController {
  constructor(private readonly settings: SettingsService) {}

  /** Any signed-in user: this decides what their report looks like. */
  @Get()
  async get(): Promise<{ modules: UiModules }> {
    return { modules: await this.settings.getUiModules() };
  }

  @Patch()
  @Roles('superadmin', 'admin')
  async set(@Body() body: { modules?: unknown }): Promise<{ modules: UiModules }> {
    return { modules: await this.settings.setUiModules(body?.modules) };
  }
}
