import { useEffect, useId, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { useLang, useT } from '../kit/i18n';
import { buildHash, parseHash } from '../kit/route';
import { Admin, Assistant, Car, Cars, Dealers, Learn, Market, MoreDots } from '../kit/ui/icons';
import { useAuth } from '../auth/AuthProvider';
import type { Area, Dest } from './routes';
import { BOTTOM_MAX, PRIMARY, activePrimary, bottomFor, primaryFor } from './menu';
import type { PrimaryId, PrimaryItem } from './menu';
import type { Role } from '../auth/roles';

/**
 * The ONE primary menu (UX refactor 2026-10-21, docs/ux/UX-REFACTOR.md section 1; decision D22):
 * Car, All cars, Market, Dealers, Learn, Admin, hidden by role (shell/menu.ts PRIMARY).
 *
 *   >= 1024 px  TopNav: every entry in the header row (Georgian uses the condensed labels).
 *   <  1024 px  BottomNav: the first four entries in the bottom order (Car, All cars, Market, Assistant; menu.ts
 *               BOTTOM_ORDER) + "More" (a small sheet with the rest).
 *
 * Both are a <nav> of real links with aria-current. Exactly one is rendered (useWide).
 * MoreNav is kept as an export for App.tsx but renders nothing: there is no second tier.
 *
 * Each entry remembers where the reader last was inside it (this session only), so
 * Car -> Market -> Car comes back to the same car. Tapping the entry you are in goes to its start.
 */

/* i18n:keys */
export const DEST_LABEL: Record<Dest, string> = {
  car: 'Car', market: 'Market', signals: 'Signals', learn: 'Learn',
};
/* i18n:end */

const ICON: Record<PrimaryId, ComponentType<{ size?: number }>> = {
  car: Car, cars: Cars, market: Market, dealers: Dealers, learn: Learn, assistant: Assistant, admin: Admin,
};

/** Last address per primary entry, without an open sheet (a sheet is not a place). */
const last: Partial<Record<PrimaryId, string>> = {};

/** Remember the address under its primary entry. `dest` is ignored (kept for App.tsx's call). */
export function useRememberPlace(_dest: Dest | null, hash: string) {
  useEffect(() => {
    const r = parseHash(hash);
    const id = activePrimary(r.path);
    // The chat is another app (/chat/): its entry always links there, never to an old #/assistant address.
    if (!id || id === 'assistant') return;
    r.query.delete('sheet');
    last[id] = buildHash(r.path, r.query);
  }, [hash]);
}

function hrefFor(m: PrimaryItem, current: PrimaryId | null): string {
  if (m.id !== current && last[m.id]) return last[m.id]!;
  return m.href;
}

function currentPath(): string[] {
  try { return parseHash(window.location.hash).path; } catch { return []; }
}

/**
 * After a nav tap, move focus to the new page's heading (once it has rendered), so keyboard
 * and screen-reader users land on the question the page answers instead of the nav.
 */
export function useFocusAfterNav(hash: string): () => void {
  const pending = useRef(0);
  useEffect(() => {
    if (!pending.current || Date.now() - pending.current > 1500) { pending.current = 0; return; }
    pending.current = 0;
    const id = window.setTimeout(() => {
      const h = document.querySelector<HTMLElement>('.dl-shell-body h1');
      if (!h) return;
      if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
      h.focus({ preventScroll: false });
    }, 60);
    return () => window.clearTimeout(id);
  }, [hash]);
  return () => { pending.current = Date.now(); };
}

function usePrimary(bottom = false): { items: PrimaryItem[]; on: PrimaryId | null } {
  const { user } = useAuth();
  const items = bottom ? bottomFor(user?.role ?? null) : primaryFor(user?.role ?? null);
  return { items, on: activePrimary(currentPath(), items) };
}

export function TopNav({ onGo }: { current?: Dest | null; onGo: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const { items, on } = usePrimary();
  if (!items.length) return null;
  const condensed = lang === 'ka';
  return (
    <nav className={`dl-topnav${condensed ? ' dl-topnav--ka' : ''}`} aria-label={t('Main')} data-tour="shell.nav">
      <ul>
        {items.map((m) => {
          const Icon = ICON[m.id];
          const active = m.id === on;
          const label = condensed && m.short ? t(m.short) : t(m.label);
          return (
            <li key={m.id}>
              <a href={hrefFor(m, on)} aria-current={active ? 'page' : undefined} className={active ? 'on' : undefined}
                 onClick={onGo} data-nav={m.id} aria-label={label !== t(m.label) ? t(m.label) : undefined}>
                <Icon size={18} />
                <span>{label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function BottomNav({ onGo }: { current?: Dest | null; onGo: () => void }) {
  const t = useT();
  // One Georgian label per entry at every width (final gate: All cars read 'მანქანები' in the header, 'ყველა მანქანა' here).
  const { lang } = useLang();
  const labelOf = (m: { label: string; short?: string }) => t(lang === 'ka' && m.short ? m.short : m.label);
  // fefix1: the bottom bar has its own order (menu.ts BOTTOM_ORDER), so the chat is one tap away on a phone.
  const { items, on } = usePrimary(true);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLElement>(null);
  const panelId = useId();
  const main = items.slice(0, BOTTOM_MAX);
  const rest = items.slice(BOTTOM_MAX);
  const restOn = rest.some((m) => m.id === on);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [open]);

  if (!items.length) return null;
  const cols = main.length + (rest.length ? 1 : 0);
  return (
    <nav className="dl-bottomnav" aria-label={t('Main')} data-tour="shell.nav" ref={box}>
      {open && rest.length > 0 && (
        <ul className="dl-bottomnav-more" id={panelId}>
          {rest.map((m) => {
            const Icon = ICON[m.id];
            return (
              <li key={m.id}>
                <a href={hrefFor(m, on)} aria-current={m.id === on ? 'page' : undefined} className={m.id === on ? 'on' : undefined}
                   onClick={() => { setOpen(false); onGo(); }} data-nav={m.id}>
                  <Icon size={20} /><span>{labelOf(m)}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      <ul style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {main.map((m) => {
          const Icon = ICON[m.id];
          const active = m.id === on;
          return (
            <li key={m.id}>
              <a href={hrefFor(m, on)} aria-current={active ? 'page' : undefined} className={active ? 'on' : undefined}
                 onClick={onGo} data-nav={m.id}>
                <Icon size={22} /><span>{labelOf(m)}</span>
              </a>
            </li>
          );
        })}
        {rest.length > 0 && (
          <li>
            <button type="button" className={`dl-bottomnav-morebtn${restOn ? ' on' : ''}`} aria-expanded={open}
                    aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
              <MoreDots size={22} /><span>{t('More')}</span>
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
}

/** True at 1024px and up: the nav sits in the header and sheets are drawers (spec 7). */
export function useWide(): boolean {
  const q = '(min-width: 1024px)';
  const get = () => { try { return window.matchMedia(q).matches; } catch { return false; } };
  const [wide, setWide] = useState(get);
  useEffect(() => {
    let mq: MediaQueryList;
    try { mq = window.matchMedia(q); } catch { return; }
    const f = () => setWide(mq.matches);
    f();
    mq.addEventListener?.('change', f);
    return () => mq.removeEventListener?.('change', f);
  }, []);
  return wide;
}

/** No second tier any more (UX refactor): kept so App.tsx's call compiles; renders nothing. */
export function MoreNav(_props: { current: Area | null; role: Role | null; onGo?: () => void }) {
  return null;
}

/** Every primary entry (for tests and the home page). */
export { PRIMARY };
