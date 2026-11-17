import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useT } from '../i18n';
import { Close, Ok, Warn } from './icons';

/**
 * A short message that does not move the page (saved, copied, "could not save"). The one
 * Toast for the whole app (it replaces vin-central's ui/Toast.tsx).
 *
 *   const toast = useToast();
 *   toast('Saved');                          // 5 s, polite
 *   toast('Could not save', { tone: 'bad' }); // 9 s, assertive (role="alert")
 *
 * Words and an icon, never colour alone; a Close button; it stays while the pointer or
 * keyboard focus is on it; at most three at a time (the oldest goes first). The caller passes
 * the message already translated.
 */
export type ToastTone = 'ok' | 'bad' | 'info';
interface Item { id: number; text: string; tone: ToastTone; ms: number }

const Ctx = createContext<(text: string, o?: { tone?: ToastTone; ms?: number }) => void>(() => {});
export const useToast = () => useContext(Ctx);

const MAX = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, o: { tone?: ToastTone; ms?: number } = {}) => {
    const tone = o.tone ?? 'ok';
    const ms = o.ms ?? (tone === 'bad' ? 9000 : 5000);
    setItems((cur) => [...cur, { id: ++seq.current, text, tone, ms }].slice(-MAX));
  }, []);
  const drop = useCallback((id: number) => setItems((cur) => cur.filter((i) => i.id !== id)), []);
  const value = useMemo(() => push, [push]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="dl-toasts">
        {items.map((i) => <ToastItem key={i.id} item={i} onDone={() => drop(i.id)} />)}
      </div>
    </Ctx.Provider>
  );
}

function ToastItem({ item, onDone }: { item: Item; onDone: () => void }) {
  const t = useT();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const id = window.setTimeout(onDone, item.ms);
    return () => window.clearTimeout(id);
  }, [held, item.ms, onDone]);
  const Icon = item.tone === 'ok' ? Ok : Warn;
  return (
    <div className={'dl-toast dl-toast--' + item.tone} role={item.tone === 'bad' ? 'alert' : 'status'}
         onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
         onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <Icon size={18} />
      <span>{item.text}</span>
      <button type="button" className="dl-iconbtn" aria-label={t('Dismiss')} onClick={onDone}><Close size={16} /></button>
    </div>
  );
}
