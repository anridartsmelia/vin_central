import { Injectable } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';

export const DEMO_HOLD_KEY = 'demoHold';

/** app_settings 'demoHold': { enabled, until?, reason?, setBy?, setAt? } */
export interface DemoHoldState {
  enabled: boolean;
  /** enabled and not past `until` */
  active: boolean;
  until: string | null;
  reason: string | null;
  setBy: string | null;
  setAt: string | null;
}

/**
 * The demo hold: a flag that keeps the heavy scheduled work (the nightly pipelines) from starting while the platform is being
 * shown. It does not stop what is already running and it does not touch scrape schedules, the lease reaper or retention.
 * `until` makes it expire by itself, so a hold forgotten after a presentation does not stop the nightly run for ever.
 * Set it with `node dist/scheduler/scheduler.cli.js hold on --until 2026-10-22T18:00:00Z --reason "investor demo"`.
 */
@Injectable()
export class DemoHoldService {
  constructor(private readonly settings: SettingsService) {}

  async get(now: Date = new Date()): Promise<DemoHoldState> {
    const raw = (await this.settings.getRaw(DEMO_HOLD_KEY)) as Record<string, unknown> | null;
    return DemoHoldService.interpret(raw, now);
  }

  static interpret(raw: Record<string, unknown> | null | undefined, now: Date): DemoHoldState {
    const enabled = !!raw && raw.enabled === true;
    const untilMs = raw && typeof raw.until === 'string' ? Date.parse(raw.until) : NaN;
    return {
      enabled,
      active: enabled && (Number.isNaN(untilMs) || untilMs > now.getTime()),
      until: Number.isNaN(untilMs) ? null : new Date(untilMs).toISOString(),
      reason: raw && typeof raw.reason === 'string' ? raw.reason.slice(0, 300) : null,
      setBy: raw && typeof raw.setBy === 'string' ? raw.setBy : null,
      setAt: raw && typeof raw.setAt === 'string' ? raw.setAt : null,
    };
  }

  async set(enabled: boolean, opts: { until?: string | null; reason?: string | null; by?: string | null } = {}): Promise<DemoHoldState> {
    if (opts.until) {
      const ms = Date.parse(opts.until);
      if (Number.isNaN(ms)) throw new Error(`until "${opts.until}" is not a date`);
    }
    const value = {
      enabled,
      until: enabled && opts.until ? new Date(Date.parse(opts.until)).toISOString() : null,
      reason: enabled ? (opts.reason ?? null) : null,
      setBy: opts.by ?? null,
      setAt: new Date().toISOString(),
    };
    await this.settings.setRaw(DEMO_HOLD_KEY, value);
    return this.get();
  }
}
