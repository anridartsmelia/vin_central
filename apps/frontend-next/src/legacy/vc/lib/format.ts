import { activeLang } from '../../../kit/i18n';
import { date as fmtDate, usd } from '../../../kit/fmt';
// Small helpers to turn raw data into friendly, human-readable text.

/**
 * Basic VIN sanity check with a plain-language reason, in the app's language (fefix1: the hint was English on the
 * Georgian collect page). Georgian drafts are [native].
 */
export function vinCheck(raw: string, lang = activeLang()): { ok: boolean; hint: string } {
  const ka = lang === 'ka';
  const vin = raw.trim().toUpperCase();
  if (vin.length === 0) return { ok: false, hint: '' };
  if (/[^A-Z0-9]/.test(vin)) return { ok: false, hint: ka ? 'მხოლოდ ასოები და ციფრები — გამოტოვებებისა და ტირეების გარეშე.' : 'Only letters and numbers — no spaces or dashes.' };
  if (vin.length < 11) return { ok: false, hint: ka ? `განაგრძეთ — VIN, როგორც წესი, 17 სიმბოლოა (${vin.length}/17).` : `Keep going — a VIN is usually 17 characters (${vin.length}/17).` };
  if (vin.length > 17) return { ok: false, hint: ka ? 'ცოტა გრძელია — VIN 17 სიმბოლოა.' : 'That’s a bit long — a VIN is 17 characters.' };
  if (vin.length === 17) return { ok: true, hint: ka ? 'სწორ VIN-ს ჰგავს ✓' : 'Looks like a valid VIN ✓' };
  return { ok: true, hint: ka ? `${vin.length}/17 სიმბოლო` : `${vin.length}/17 characters` };
}

/** "2014 Nissan Altima" or a graceful fallback. */
export function vehicleName(v: { year?: number | null; make?: string | null; model?: string | null }): string {
  const parts = [v.year, titleCase(makeFromCode(v.make)), titleCase(v.model)].filter(Boolean);
  return parts.length ? parts.join(' ') : (activeLang() === 'ka' ? 'უცნობი მანქანა' /* [native] */ : 'Unknown vehicle');
}

/** Copart's short make codes (TOYT, HYUN, VOLV, JEP ...) as the make is written (the Car page says TOYOTA). */
const MAKE_CODES: Record<string, string> = {
  TOYT: 'Toyota', NISS: 'Nissan', CHEV: 'Chevrolet', HOND: 'Honda', HYUN: 'Hyundai', MERZ: 'Mercedes-Benz',
  VOLK: 'Volkswagen', LEXS: 'Lexus', MAZD: 'Mazda', SUBA: 'Subaru', MITS: 'Mitsubishi', CHRY: 'Chrysler',
  DODG: 'Dodge', INFI: 'Infiniti', ACUR: 'Acura', CADI: 'Cadillac', LINC: 'Lincoln', JAGU: 'Jaguar',
  PORS: 'Porsche', VOLV: 'Volvo', LNDR: 'Land Rover', LAND: 'Land Rover', BUIC: 'Buick', TESL: 'Tesla',
  MASE: 'Maserati', GENS: 'Genesis', JEP: 'Jeep', JEEP: 'Jeep', CHRS: 'Chrysler', PONT: 'Pontiac',
  SATU: 'Saturn', SCIO: 'Scion', SUZI: 'Suzuki', ISU: 'Isuzu', ALFA: 'Alfa Romeo', BENT: 'Bentley', FERR: 'Ferrari',
  LAMO: 'Lamborghini', ROL: 'Rolls-Royce', MERC: 'Mercury', OLDS: 'Oldsmobile', HUMM: 'Hummer', SMRT: 'Smart',
};

export function makeFromCode(make?: string | null): string | null {
  if (!make) return make ?? null;
  return MAKE_CODES[make.trim().toUpperCase()] ?? make;
}

export function titleCase(s?: string | null): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function timeAgo(iso: string): string {
  // The app's language (kit/i18n): Georgian drafts are [native].
  const ka = activeLang() === 'ka';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return ka ? 'ახლახან' : 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return ka ? `${mins} წთ-ის წინ` : `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return ka ? `${hrs} სთ-ის წინ` : `${hrs} hr ago`;
  // fefix1: an older date in the reader's words ("26 Jul 2026" / "26 ივლ 2026"), never ISO on screen.
  return fmtDate(new Date(then).toISOString().slice(0, 10), ka ? 'ka' : 'en');
}

/** Whole dollars with separators, the same in every browser (fefix1: was the browser's own number format). */
export function money(n: number | null | undefined): string {
  if (n == null) return '—';
  return usd(n);
}
