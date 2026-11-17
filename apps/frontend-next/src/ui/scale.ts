export interface Box { w: number; h: number; l: number; r: number; t: number; b: number; }

export const nice = (max: number, ticks = 4) => {
  if (max <= 0) return [0, 1];
  const raw = max / ticks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
};

/** Short month label: 2025-01 -> Jan '25 */
export const mon = (iso: string) => {
  const d = new Date(iso + 'T00:00:00');
  return `${d.toLocaleString('en', { month: 'short' })} '${String(d.getFullYear()).slice(2)}`;
};

export const path = (pts: [number, number][]) =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

export const area = (top: [number, number][], bot: [number, number][]) =>
  path(top) + ' L' + [...bot].reverse().map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L') + ' Z';
