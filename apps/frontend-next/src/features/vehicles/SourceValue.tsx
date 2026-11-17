import { useState } from 'react';
import { Check, Chevron, Warn } from '../../legacy/vc/ui/icons';
import { useLang } from '../../legacy/vc/ui/lang';

export interface AttrValue {
  source: string;
  value: string | null;
  unit?: string | null;
}

/** What each system is called by someone who does not work on it. */
const SOURCE_NAME: Record<string, string> = {
  apiauctions: 'Auction data',
  iaai: 'IAAI',
  copart: 'Copart',
  nhtsa: 'Manufacturer record',
  autohelperbot: 'Auction listing',
  carfax: 'CarFax',
};
const sourceName = (s: string) => SOURCE_NAME[s.toLowerCase()] ?? s;

const T = {
  agree: ['all sources agree', 'ყველა წყარო ეთანხმება'],
  disagree: ['sources disagree', 'წყაროები არ ემთხვევა'],
  only: ['one source', 'ერთი წყარო'],
  doubt: ['looks wrong', 'საეჭვოა'],
} as const;

const MONEY = /^\s*\$?\s*([\d\s,]+(?:\.\d+)?)\s*(usd|\$)?\s*$/i;

/**
 * The ways one source might write the same fact another writes differently.
 *
 * Without this the strip called three things disagreements that were not:
 * "Clearwater (FL)" against "Clearwater", "Clear (Florida)" against "Clear",
 * "Sedan/Saloon" against "Sedan". Three false alarms out of four teaches the
 * reader to ignore the amber, which costs more than showing nothing would.
 *
 * Slashes only split alphabetic alternatives — `07/27/2026` is a date, not a
 * list, and splitting it would invent agreement that is not there.
 */
function aliases(key: string): Set<string> {
  const base = key.trim().toLowerCase();
  const out = new Set<string>([base]);
  const noParens = base.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (noParens) out.add(noParens);
  for (const v of [base, noParens]) {
    if (/^[a-z\s/&-]+$/.test(v) && v.includes('/')) {
      for (const part of v.split('/')) {
        const p = part.trim();
        if (p) out.add(p);
      }
    }
  }
  return out;
}

/** Every source is describing the same thing if each shares wording with the first. */
function allAgree(keys: string[]): boolean {
  if (keys.length <= 1) return true;
  const sets = keys.map(aliases);
  return sets.every((s) => [...s].some((a) => sets[0].has(a)) || [...sets[0]].some((a) => s.has(a)));
}

/**
 * Normalise one source's raw value so two sources reporting the same fact look
 * the same. `2150 USD` and `$ 2 150 USD` were the same market value rendered
 * two ways, which read as a disagreement that was not there.
 */
export function normalise(value: string | null, unit?: string | null): {
  text: string;
  key: string;
  doubt?: string;
} {
  const raw = String(value ?? '').trim();
  const u = (unit ?? '').trim();
  const money = MONEY.exec(raw);

  if (money && (/^(usd|\$)$/i.test(u) || /\$|usd/i.test(raw))) {
    const n = Number(money[1].replace(/[\s,]/g, ''));
    if (Number.isFinite(n)) {
      if (n === 0) return { text: 'not reported', key: 'zero', doubt: 'Reported as 0' };
      return { text: `$${n.toLocaleString('en-US')}`, key: `money:${n}` };
    }
  }

  const escaped = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = u && !new RegExp(`\\b${escaped}\\b`, 'i').test(raw) ? `${raw} ${u}` : raw;

  const dist = /^(\d[\d\s,]*)\s*(mi|km)\b/i.exec(text);
  if (dist) {
    const n = Number(dist[1].replace(/[\s,]/g, ''));
    if (Number.isFinite(n) && n <= 10) {
      return { text, key: `dist:${n}`, doubt: 'Implausibly low — treat as not reported' };
    }
    return { text, key: `dist:${n}` };
  }
  return { text, key: text.toLowerCase() };
}

/**
 * One fact, from however many sources reported it.
 *
 * The drawer used to stack every source as its own row, tagged with the
 * system's internal name — `APIAUCTIONS 2150 USD`, `AUTOHELPERBOT $ 2 150 USD`
 * — so the loudest thing on screen was where data came from, and the quietest
 * was what the car actually is. Four systems agreeing is not information.
 *
 * So: show the value once. Agreement collapses to a tick. **Disagreement is the
 * thing that opens** — it is the only case where the provenance changes what
 * you should do, and it is exactly the case a doll would produce.
 */
export function SourceValue({ values }: { values: AttrValue[] }) {
  const { lang } = useLang();
  const i = lang === 'ka' ? 1 : 0;
  const [open, setOpen] = useState(false);

  const shown = values.map((v) => ({ ...v, ...normalise(v.value, v.unit) }));
  const agreed = allAgree(shown.map((s) => s.key));
  const doubtful = shown.some((s) => s.doubt);
  // When they agree, show the most specific wording — "Clearwater (FL)" tells
  // you more than "Clearwater", and one source having the detail is not a
  // reason to hide it.
  const primary = agreed
    ? [...shown].sort((a, b) => b.text.length - a.text.length)[0]
    : shown[0];

  if (shown.length === 1) {
    return (
      <span className={`sv ${primary.doubt ? 'doubt' : ''}`}>
        <span className="sv-val">{primary.text}</span>
        {primary.doubt && <Warn size={12} />}
        <span className="sv-note" title={sourceName(primary.source)}>{T.only[i]}</span>
      </span>
    );
  }

  if (agreed) {
    return (
      <span className={`sv ${doubtful ? 'doubt' : ''}`}>
        <span className="sv-val">{primary.text}</span>
        {doubtful ? <Warn size={12} /> : <Check size={12} />}
        <span
          className="sv-note"
          title={shown.map((s) => sourceName(s.source)).join(', ')}
        >
          {doubtful ? T.doubt[i] : T.agree[i]}
        </span>
      </span>
    );
  }

  return (
    <span className="sv disagree">
      <span className="sv-val">{primary.text}</span>
      <button
        type="button"
        className={`sv-toggle ${open ? 'on' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Warn size={12} /> {T.disagree[i]} <Chevron size={12} />
      </button>
      {open && (
        <span className="sv-breakdown">
          {shown.map((s) => (
            <span key={s.source} className={`sv-row ${s.doubt ? 'doubt' : ''}`}>
              <b>{sourceName(s.source)}</b>
              <span>{s.text}</span>
              {s.doubt && <em title={s.doubt}>⚠</em>}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
