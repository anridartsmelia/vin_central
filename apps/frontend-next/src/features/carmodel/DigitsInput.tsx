import { useEffect, useState } from 'react';

/**
 * A whole-number field shown as plain digits (a year must not read "2,015", which the
 * shared NumberInput would show). Commits on blur, on Enter, or 600 ms after typing stops;
 * input out of range is clamped on commit, and an empty box goes back to the last value,
 * never to 0. Render it inside a <Field>, which supplies id and aria-describedby.
 * tips-check: field-inside
 */
export default function DigitsInput({ value, min, max, onCommit, ...aria }: {
  value: number; min: number; max: number; onCommit: (v: number) => void;
  id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(String(value)); }, [value, focused]);
  const commit = (s: string) => {
    const n = Number(s.replace(/\D/g, ''));
    if (!s.trim() || !Number.isFinite(n) || n === 0) { setText(String(value)); return; }
    const v = Math.min(max, Math.max(min, Math.round(n)));
    setText(String(v));
    if (v !== value) onCommit(v);
  };
  useEffect(() => {
    if (!focused) return;
    const n = Number(text);
    if (!text.trim() || !Number.isFinite(n) || n < min || n > max || n === value) return;
    const id = setTimeout(() => onCommit(n), 600);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, focused]);
  return (
    <input inputMode="numeric" autoComplete="off" value={text} {...aria}
           onFocus={() => setFocused(true)}
           onBlur={(e) => { setFocused(false); commit(e.target.value); }}
           onChange={(e) => setText(e.target.value)}
           onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); }} />
  );
}
