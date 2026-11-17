import { useEffect, useState } from 'react';

export interface NumberField {
  /** What the input shows — may be empty or mid-edit. */
  text: string;
  set: (s: string) => void;
  /** The last value that was actually valid. Requests depend on this. */
  value: number;
  /** True while `text` is not a usable number, so the field can say so. */
  invalid: boolean;
}

/**
 * A number input that does not fire a request on every keystroke, and does not
 * turn an empty box into zero.
 *
 * Binding a request straight to `Number(e.target.value)` has two failure modes
 * that look like bugs in the model rather than in the form. Clearing the field
 * yields `Number('') === 0`, so the API is asked to price a model-year-0 car
 * and answers with whatever that implies. And typing "180000" fires six
 * forecasts, five of which are for mileages the user never meant — visible as
 * a card that flickers through wrong numbers before settling.
 *
 * So the text and the committed value are separate: the box shows whatever is
 * typed, and `value` only moves to a number that is finite and inside the
 * allowed range, after `delay` ms of quiet.
 */
export function useNumberField(initial: number, min: number, max: number,
                               delay = 400): NumberField {
  const [text, setText] = useState(String(initial));
  const [value, setValue] = useState(initial);

  const n = Number(text);
  const ok = text.trim() !== '' && Number.isFinite(n) && n >= min && n <= max;

  useEffect(() => {
    if (!ok) return;                       // keep the last good value
    if (n === value) return;
    const id = setTimeout(() => setValue(n), delay);
    return () => clearTimeout(id);
  }, [n, ok, value, delay]);

  return { text, set: setText, value, invalid: !ok };
}
