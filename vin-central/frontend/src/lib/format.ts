// Small helpers to turn raw data into friendly, human-readable text.

/** Basic VIN sanity check with a plain-language reason. */
export function vinCheck(raw: string): { ok: boolean; hint: string } {
  const vin = raw.trim().toUpperCase();
  if (vin.length === 0) return { ok: false, hint: '' };
  if (/[^A-Z0-9]/.test(vin)) return { ok: false, hint: 'Only letters and numbers — no spaces or dashes.' };
  if (vin.length < 11) return { ok: false, hint: `Keep going — a VIN is usually 17 characters (${vin.length}/17).` };
  if (vin.length > 17) return { ok: false, hint: 'That’s a bit long — a VIN is 17 characters.' };
  if (vin.length === 17) return { ok: true, hint: 'Looks like a valid VIN ✓' };
  return { ok: true, hint: `${vin.length}/17 characters` };
}

/** "2014 Nissan Altima" or a graceful fallback. */
export function vehicleName(v: { year?: number | null; make?: string | null; model?: string | null }): string {
  const parts = [v.year, titleCase(v.make), titleCase(v.model)].filter(Boolean);
  return parts.length ? parts.join(' ') : 'Unknown vehicle';
}

export function titleCase(s?: string | null): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return new Date(iso).toLocaleDateString();
}

export function money(n: number | null | undefined): string {
  if (n == null) return '—';
  return `$${n.toLocaleString()}`;
}
