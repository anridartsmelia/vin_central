/**
 * A small 5-field cron (minute hour day-of-month month day-of-week) evaluated in a named time zone.
 *
 * Written here instead of pulling in a library because no new dependency was allowed (package.json has one owner) and the
 * nightly pipelines only need this much: `*`, lists, ranges and steps (a star with a step, or a range with a step such as 10-40/10).
 * Day-of-week 0 and 7 are Sunday.
 * When both day-of-month and day-of-week are restricted a day matches if EITHER does (the classic rule).
 * No names (JAN, MON), no @macros, no seconds.
 */

export interface CronSpec {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domAny: boolean;
  dowAny: boolean;
  source: string;
}

function parseField(raw: string, min: number, max: number, label: string): { set: Set<number>; any: boolean } {
  const set = new Set<number>();
  let any = false;
  for (const part of raw.split(',')) {
    if (!part) throw new Error(`${label}: empty list element`);
    const [rangePart, stepPart, extra] = part.split('/');
    if (extra !== undefined) throw new Error(`${label}: "${part}" has two steps`);
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) throw new Error(`${label}: bad step "${stepPart}"`);
      step = Number(stepPart);
    }
    let lo: number;
    let hi: number;
    if (rangePart === '*') {
      lo = min;
      hi = max;
      if (stepPart === undefined) any = true;
    } else {
      const m = /^(\d+)(?:-(\d+))?$/.exec(rangePart);
      if (!m) throw new Error(`${label}: cannot read "${rangePart}"`);
      lo = Number(m[1]);
      hi = m[2] !== undefined ? Number(m[2]) : stepPart !== undefined ? max : lo;
    }
    if (lo < min || hi > max || lo > hi) throw new Error(`${label}: ${lo}-${hi} is outside ${min}-${max}`);
    for (let v = lo; v <= hi; v += step) set.add(v);
  }
  return { set, any };
}

export function parseCron(expr: string): CronSpec {
  if (typeof expr !== 'string') throw new Error('a cron expression is a string');
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`a cron expression has 5 fields (minute hour day month weekday), got ${parts.length}`);
  const minute = parseField(parts[0], 0, 59, 'minute');
  const hour = parseField(parts[1], 0, 23, 'hour');
  const dom = parseField(parts[2], 1, 31, 'day of month');
  const month = parseField(parts[3], 1, 12, 'month');
  const dowRaw = parseField(parts[4], 0, 7, 'day of week');
  const dow = new Set<number>([...dowRaw.set].map((d) => (d === 7 ? 0 : d)));
  return { minute: minute.set, hour: hour.set, dom: dom.set, month: month.set, dow, domAny: dom.any, dowAny: dowRaw.any, source: expr.trim() };
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = Sunday */
  dow: number;
}

const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock fields of an instant in a time zone. Throws RangeError for an unknown zone name. */
export function localParts(at: Date, timeZone: string): LocalParts {
  const out: Record<string, string> = {};
  for (const p of formatterFor(timeZone).formatToParts(at)) out[p.type] = p.value;
  return {
    year: Number(out.year), month: Number(out.month), day: Number(out.day),
    hour: Number(out.hour) % 24, minute: Number(out.minute), dow: DOW[out.weekday] ?? 0,
  };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    formatterFor(tz).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function cronMatches(spec: CronSpec, p: LocalParts): boolean {
  if (!spec.minute.has(p.minute) || !spec.hour.has(p.hour) || !spec.month.has(p.month)) return false;
  const domOk = spec.dom.has(p.day);
  const dowOk = spec.dow.has(p.dow);
  if (spec.domAny && spec.dowAny) return true;
  if (spec.domAny) return dowOk;
  if (spec.dowAny) return domOk;
  return domOk || dowOk;
}

/** "2026-10-21T02:00" : the slot as wall-clock time in the zone; the run_key of a scheduled run. */
export function slotKey(p: LocalParts): string {
  const z = (n: number, w = 2): string => String(n).padStart(w, '0');
  return `${z(p.year, 4)}-${z(p.month)}-${z(p.day)}T${z(p.hour)}:${z(p.minute)}`;
}

export interface DueSlot {
  /** the instant of the slot (UTC minute) */
  at: Date;
  key: string;
}

/**
 * The most recent slot of `spec` at or before `now`, looking back at most `windowMinutes`. null when there is none in the window.
 * Walks back one UTC minute at a time (a time-zone offset is a whole number of minutes, so every local minute is visited).
 */
export function latestSlot(spec: CronSpec, timeZone: string, now: Date, windowMinutes: number): DueSlot | null {
  const minuteMs = 60_000;
  const start = Math.floor(now.getTime() / minuteMs) * minuteMs;
  for (let i = 0; i <= windowMinutes; i++) {
    const at = new Date(start - i * minuteMs);
    const p = localParts(at, timeZone);
    if (cronMatches(spec, p)) return { at, key: slotKey(p) };
  }
  return null;
}
