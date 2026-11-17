import { useEffect, useState } from 'react';
import { count } from '../fmt';

/**
 * A number field with thousands separators while you read it and plain digits while you type
 * (spec 6). Render it inside a <Field>, which supplies id and aria-describedby.
 * tips-check: field-inside
 */
export default function NumberInput({ value, onChange, unit, min, max, step, placeholder, id, ...aria }: {
  value: number | null;
  onChange: (v: number | null) => void;
  unit?: '$' | '%' | 'km' | '%/yr';
  min?: number; max?: number; step?: number;
  placeholder?: string;
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => { if (!focused) setText(value == null ? '' : String(value)); }, [value, focused]);
  const shown = focused ? text : (value == null ? '' : count(value).replace('−', '-'));
  const commit = (s: string) => {
    const clean = s.replace(/[,\s$%]/g, '').replace('−', '-');
    // An unchanged value is not a change: a blur that only leaves the field (or one the browser fires while the page
    // is being replaced by another route) must not call onChange, which may rewrite the address (Car page repair).
    if (clean === '') { if (value != null) onChange(null); return; }
    let n = Number(clean);
    if (!Number.isFinite(n)) return;
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    if (n !== value) onChange(n);
  };
  const before = unit === '$';
  return (
    <span className="dl-numinput">
      {before && <span className="dl-numinput-unit" aria-hidden="true">$</span>}
      <input id={id} inputMode="decimal" autoComplete="off" value={shown} placeholder={placeholder}
             step={step} {...aria}
             onFocus={() => setFocused(true)}
             onBlur={(e) => { setFocused(false); commit(e.target.value); }}
             onChange={(e) => setText(e.target.value)}
             onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); }} />
      {unit && !before && <span className="dl-numinput-unit" aria-hidden="true">{unit}</span>}
    </span>
  );
}
