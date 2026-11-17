import { useEffect, useMemo, useRef, useState } from 'react';
import type { PriceUnit } from '../api/client';
import { modelName } from '../features/carmodel/generations';
import { count } from '../kit/fmt';
import { useT, useTp } from '../kit/i18n';

/**
 * Type-to-find car picker.
 *
 * The list is 76 models deep and was a native `<select>`, which means a dealer
 * looking for a Sonata scrolls past sixty other cars to reach it. Worse, the
 * list is ordered by how many sales sit behind each model — sensible for
 * deciding which forecasts to trust, useless for finding a car by name.
 *
 * So: type any part of the make, model or generation code and the list
 * narrows. Matching is per-word and order-independent, because people type
 * "sonata hyundai" as often as "hyundai sonata", and ignores the bracket
 * codes' punctuation so "xv50" finds "[XV50]".
 *
 * The sales count stays visible on every row. It is the reader's only cue that
 * a forecast for a car with 1,846 past sales deserves more weight than one
 * with 83, and hiding it to make the list tidier would remove the one number
 * that says how much to trust the answer.
 *
 * Names read with production years ("Toyota Camry (2012-2017)", spec 8.2); the
 * generation code still matches a search, so "xv50" finds it. Inside a <Field>
 * the Field wires id / aria-describedby onto the input.
 * tips-check: field-inside
 */
export default function CarPicker({ units, value, onChange, id, ...aria }: {
  units: PriceUnit[];
  value: string;
  onChange: (unit: string) => void;
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}) {
  const t = useT();
  const tp = useTp();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const matches = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return units;
    return units.filter((u) => {
      const hay = (u.unit + ' ' + modelName(u.unit)).toLowerCase().replace(/[[\]()]/g, ' ');
      return terms.every((t) => hay.includes(t));
    });
  }, [units, query]);

  // Keep the highlighted row in view when arrowing through a long list.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.children[active] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  useEffect(() => { setActive(0); }, [query]);

  // Close on a click anywhere else. Without this the list stays open behind
  // the next card the user goes to read.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false); setQuery('');
      }
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const choose = (u: string) => { onChange(u); setOpen(false); setQuery(''); };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      setActive((i) => {
        const n = matches.length;
        if (!n) return 0;
        return e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n;
      });
    } else if (e.key === 'Enter') {
      if (open && matches[active]) { e.preventDefault(); choose(matches[active].unit); }
    } else if (e.key === 'Escape') {
      setOpen(false); setQuery('');
    }
  };

  const current = units.find((u) => u.unit === value);

  return (
    <div className="picker" ref={boxRef}>
      <input
        id={id}
        className="picker-input"
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={id ? `${id}-list` : undefined}
        {...aria}
        placeholder={t('type to search, e.g. camry or xv50')}
        value={open ? query : (value ? modelName(value) : '')}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onFocus={() => { setOpen(true); setQuery(''); }}
        onKeyDown={onKey}
      />
      {!open && current && (
        <span className="picker-count" aria-hidden>{tp('{n} sales', { n: count(current.sales) })}</span>
      )}
      <span className="picker-chev" aria-hidden>{open ? '▴' : '▾'}</span>

      {open && (
        <ul className="picker-list" id={id ? `${id}-list` : undefined} role="listbox" ref={listRef}>
          {matches.length === 0 && (
            <li className="picker-empty">
              {tp('No car matches “{query}”. Try just the model, like sonata.', { query })}
            </li>
          )}
          {matches.map((u, i) => (
            <li key={u.unit} role="option" aria-selected={u.unit === value}
                className={'picker-opt' + (i === active ? ' on' : '')
                          + (u.unit === value ? ' sel' : '')}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => { e.preventDefault(); choose(u.unit); }}>
              <span className="picker-name">{modelName(u.unit)}</span>
              <span className="picker-meta">{tp('{n} sales', { n: count(u.sales) })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
