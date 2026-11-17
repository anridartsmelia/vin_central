import { useMemo } from 'react';
import { formatValue } from '../fmt';
import type { Fmt } from '../fmt';
import { useTx } from '../i18n';
import { LEVEL_DOTS } from './confidence';
import { useLevelWords } from './ConfidenceBadge';
import { useExplain } from './context';
import { useTip } from './Tip';
import type { Level, NumberSpec } from './types';

export interface NumProps<D> {
  value: number | null | undefined;
  fmt: Fmt;
  /** REQUIRED: every number explains itself (spec 5.2). tips-check also enforces it. */
  explain: NumberSpec<D>;
  data: D;
  size?: 'hero' | 'row' | 'inline' | 'cell';
  /** Confidence glyphs shown inline after the value. Default: explain.level(data), if any. */
  level?: Level;
  /** Shown when value is null: never 0 (e.g. "not estimated"). */
  missing?: string;
  /** Override the visible text (e.g. a range "$5,386 - $6,384"); the sheet still opens. */
  display?: string;
  /** Accessible name of the number; default: the sheet's title. */
  label?: string;
}

/**
 * Every money / time / count figure (spec 5.2, 6).
 *
 * A <button> with a dotted underline and a 44px hit area (via ::after, so the visual size
 * does not change). Hover or focus: a one-sentence tip (not in dense table cells). Tap or
 * click: its number sheet. Null renders `missing`, never 0.
 */
export default function Num<D>({ value, fmt, explain, data, size = 'inline', level, missing, display, label }: NumProps<D>) {
  const x = useTx();
  const w = useLevelWords();
  const { openNumber } = useExplain();
  const text = display ?? formatValue(value ?? null, fmt, x, missing ? x.t(missing) : undefined);
  const tipText = useMemo(() => {
    try { return explain.tip(data, x); } catch { return ''; }
  }, [explain, data, x]);
  const name = useMemo(() => {
    if (label) return label;
    try { return explain.sheet(data, x).title; } catch { return explain.id; }
  }, [label, explain, data, x]);
  const lvl = level ?? (explain.level ? explain.level(data) : undefined);
  const tip = useTip({ desc: tipText || undefined, hover: size !== 'cell' });

  return (
    <>
      <button type="button" {...tip.triggerProps}
              className={`dl-num dl-num--${size}` + (value == null && !display ? ' dl-num--missing' : '')}
              aria-label={x.tp('{label}, {value}, explain', { label: name, value: text })}
              onClick={(e) => { tip.hide(); openNumber(explain, data, e.currentTarget); }}>
        <span className="dl-num-v">{text}</span>
        {lvl && size !== 'cell' && (
          <span className={`dl-conf dl-conf--${lvl} dl-num-conf`} aria-hidden="true">
            <span className="dl-conf-dots">{LEVEL_DOTS[lvl]}</span>
            {size === 'hero' && <span className="dl-conf-word">{w.word(lvl)}</span>}
          </span>
        )}
      </button>
      {size !== 'cell' && tip.render(<p>{tipText}</p>)}
    </>
  );
}
