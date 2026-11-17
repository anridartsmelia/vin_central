import { useRef } from 'react';

/**
 * A segmented control: a radiogroup with arrow-key support (spec 6, 10).
 * tips-check: field-inside
 */
export default function Segmented<K extends string>({ options, value, onChange, ariaLabel }: {
  options: { id: K; label: string }[];
  value: K;
  onChange: (k: K) => void;
  ariaLabel: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (i: number) => {
    const n = (i + options.length) % options.length;
    onChange(options[n].id);
    refs.current[n]?.focus();
  };
  return (
    <div className="dl-seg" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o, i) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value}
                tabIndex={o.id === value ? 0 : -1} ref={(el) => { refs.current[i] = el; }}
                className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(i + 1); }
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(i - 1); }
                }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
