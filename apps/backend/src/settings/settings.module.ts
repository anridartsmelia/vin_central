import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppSetting } from '../entities/app-setting.entity';
import { SpendEvent } from '../entities/spend-event.entity';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { LayoutController } from './layout.controller';

@Module({
  imports: [TypeOrmModule.forFeature([AppSetting, SpendEvent])],
  providers: [SettingsService],
  controllers: [SettingsController, LayoutController],
  exports: [SettingsService],
})
export class SettingsModule {}
