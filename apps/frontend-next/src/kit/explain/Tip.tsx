import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLang } from '../i18n';

/**
 * Tip mechanics shared by InfoTip, GlossaryTerm, Num and ConfidenceBadge (spec section 5.2).
 *
 * - Desktop: opens after 300 ms of hover, or at once on keyboard focus. Stays open while the
 *   pointer is over the trigger or the tip (WCAG 1.4.13). Click pins it (InfoTip-style
 *   triggers). Esc, a click outside, or scrolling closes it.
 * - Touch: the trigger decides (a term toggles its tip; a number opens its sheet).
 * - One tip at a time; it never takes focus. A tip with a "More" link is a non-modal popover
 *   that Tab can reach.
 * - Below 620px the tip is a strip docked above the bottom nav: no floating position to get
 *   wrong on a phone.
 * - Placed by hand with getBoundingClientRect: above, flipped below when there is no room,
 *   clamped to 16px gutters; max width min(320px, 100vw - 32px), 360px in Georgian.
 */

let closeCurrent: (() => void) | null = null;

export const HOVER_DELAY = 300;
const NARROW = 620;

export interface TipControl {
  open: boolean;
  pinned: boolean;
  show: (pin?: boolean) => void;
  hide: () => void;
  toggle: () => void;
  /** Spread onto the trigger element. */
  triggerProps: {
    ref: (el: HTMLElement | null) => void;
    onMouseEnter: () => void;
    onMouseLeave: () => void;
    onFocus: () => void;
    onBlur: (e: React.FocusEvent) => void;
    onKeyDown: (e: React.KeyboardEvent) => void;
    onPointerDown: (e: React.PointerEvent) => void;
    'aria-describedby'?: string;
  };
  /** The pointer type of the last press on the trigger ('touch', 'mouse', 'pen'). */
  lastPointer: () => string;
  /** Render this somewhere in the trigger's component: the hidden description + the bubble. */
  render: (content: ReactNode, opts?: { interactive?: boolean }) => ReactNode;
  trigger: () => HTMLElement | null;
}

/**
 * @param desc  the short text a screen reader hears (aria-describedby) without opening the tip.
 */
export function useTip({ desc, disabled = false, hover = true }:
  { desc?: string; disabled?: boolean; hover?: boolean } = {}): TipControl {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const trig = useRef<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const overBubble = useRef(false);
  const pointer = useRef('mouse');
  const descId = useId();

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
    setPinned(false);
    if (closeCurrent === hideRef.current) closeCurrent = null;
  }, []);
  const hideRef = useRef(hide);
  hideRef.current = hide;

  const show = useCallback((pin = false) => {
    if (disabled) return;
    window.clearTimeout(timer.current);
    if (closeCurrent && closeCurrent !== hideRef.current) closeCurrent();
    closeCurrent = hideRef.current;
    setOpen(true);
    if (pin) setPinned(true);
  }, [disabled]);

  const toggle = useCallback(() => { if (open) hide(); else show(true); }, [open, hide, show]);

  useEffect(() => () => { window.clearTimeout(timer.current); if (closeCurrent === hideRef.current) closeCurrent = null; }, []);

  // Esc, outside click and scroll close it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); hide(); } };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (trig.current?.contains(t)) return;
      if ((t as HTMLElement).closest?.('[data-dl-tip]')) return;
      hide();
    };
    const onScroll = () => { if (window.innerWidth >= NARROW) hide(); };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, { capture: true } as EventListenerOptions);
    };
  }, [open, hide]);

  const triggerProps: TipControl['triggerProps'] = {
    ref: (el) => { trig.current = el; },
    onMouseEnter: () => {
      if (!hover || disabled || pointer.current === 'touch') return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => show(false), HOVER_DELAY);
    },
    onMouseLeave: () => {
      window.clearTimeout(timer.current);
      if (pinned) return;
      timer.current = window.setTimeout(() => { if (!overBubble.current) hide(); }, 120);
    },
    onFocus: () => { if (pointer.current !== 'touch') show(false); },
    onBlur: (e) => {
      const next = e.relatedTarget as HTMLElement | null;
      if (next?.closest?.('[data-dl-tip]')) return;
      if (!pinned) hide();
    },
    onKeyDown: (e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); hide(); } },
    onPointerDown: (e) => { pointer.current = e.pointerType || 'mouse'; },
    ...(desc ? { 'aria-describedby': descId } : {}),
  };

  const render = (content: ReactNode, opts: { interactive?: boolean } = {}) => (
    <>
      {desc && <span id={descId} className="dl-sr">{desc}</span>}
      {open && (
        <TipBubble anchor={trig.current} interactive={!!opts.interactive}
                   onEnter={() => { overBubble.current = true; window.clearTimeout(timer.current); }}
                   onLeave={() => { overBubble.current = false; if (!pinned) hide(); }}>
          {content}
        </TipBubble>
      )}
    </>
  );

  return { open, pinned, show, hide, toggle, triggerProps, lastPointer: () => pointer.current, render,
           trigger: () => trig.current };
}

function TipBubble({ anchor, interactive, children, onEnter, onLeave }: {
  anchor: HTMLElement | null; interactive: boolean; children: ReactNode;
  onEnter: () => void; onLeave: () => void;
}) {
  const { lang } = useLang();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const narrow = typeof window !== 'undefined' && window.innerWidth < NARROW;

  useLayoutEffect(() => {
    if (narrow || !anchor || !ref.current) return;
    const a = anchor.getBoundingClientRect();
    const b = ref.current.getBoundingClientRect();
    const gutter = 16;
    let left = a.left + a.width / 2 - b.width / 2;
    left = Math.max(gutter, Math.min(left, window.innerWidth - gutter - b.width));
    const above = a.top - b.height - 8;
    const below = above < gutter;
    const top = below ? a.bottom + 8 : above;
    setPos({ left, top, below });
  }, [anchor, narrow, children]);

  const maxW = lang === 'ka' ? 360 : 320;
  const style: React.CSSProperties = narrow ? {} : {
    left: pos?.left ?? -9999, top: pos?.top ?? -9999,
    maxWidth: `min(${maxW}px, calc(100vw - 32px))`,
  };
  return createPortal(
    <div ref={ref} data-dl-tip="" role={interactive ? 'dialog' : 'tooltip'}
         aria-modal={interactive ? false : undefined}
         className={'dl-tip' + (narrow ? ' dl-tip--strip' : '') + (pos?.below ? ' dl-tip--below' : '')}
         style={style} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      {children}
    </div>,
    document.body,
  );
}
