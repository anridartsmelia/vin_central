import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../kit/i18n';
import { useToast } from '../kit/ui';
import { SignOut, User } from '../kit/ui/icons';
import { ROLE_LABEL } from '../auth/roles';
import { useAuth } from '../auth/AuthProvider';

/**
 * The account menu: who is signed in, their role in words, Dealers and Admin when the
 * header has no room for them (below 1024px) and the role may open them, and Sign out.
 * A disclosure panel like Settings, not a modal: Esc or a click outside closes it and focus
 * goes back to the button.
 *
 * Sign out asks the server to clear the session cookie. If it cannot be reached the person
 * stays signed in and is told so (a toast), instead of looking signed out while the session
 * lives on.
 */
export default function UserMenu(_props: {
  /** Ignored since the UX refactor: the account menu holds no menu entries (one primary menu, Nav.tsx). */
  showMore?: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); }
    };
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  if (!user) return null;
  // Account only: the menu entries are all in the primary menu (Nav.tsx), never here.
  const more: { id: string; href: string; label: string }[] = [];

  async function signOut() {
    setBusy(true);
    try { await logout(); }
    catch { toast(t('Could not sign out. Try again.'), { tone: 'bad' }); setBusy(false); }
  }

  return (
    <div className="dl-settings dl-usermenu" ref={box}>
      <button type="button" ref={btn} className="dl-iconbtn" aria-expanded={open} aria-controls={panelId}
              aria-label={t('Account')} data-tour="shell.account" onClick={() => setOpen((o) => !o)}>
        <User size={22} />
      </button>
      {open && (
        <div id={panelId} className="dl-settings-panel" role="group" aria-label={t('Account')}>
          <div className="dl-settings-item">
            <p className="dl-settings-label dl-usermenu-name">{user.name || user.email}</p>
            {user.name && <p className="dl-settings-hint dl-usermenu-email">{user.email}</p>}
            <p className="dl-settings-hint">{t(ROLE_LABEL[user.role])}</p>
          </div>
          {more.length > 0 && (
            <div className="dl-settings-item">
              <ul className="dl-usermenu-links">
                {more.map((m) => (
                  <li key={m.id}>
                    <a href={m.href} onClick={() => setOpen(false)}>{t(m.label)}</a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="dl-settings-item">
            <button type="button" className="dl-btn dl-btn--ghost" disabled={busy} onClick={signOut}>
              <SignOut size={18} /><span>{t('Sign out')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
