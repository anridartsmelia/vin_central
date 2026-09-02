import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext';

const initials = (s: string) =>
  s.replace(/@.*/, '').split(/[.\s_-]+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase()).join('') || '?';

/** Avatar + dropdown: identity, role and sign out in one control. */
export function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, []);

  if (!user) return null;

  return (
    <div className="usermenu" ref={ref}>
      <button className="avatar-btn" onClick={() => setOpen((o) => !o)} aria-label="Account">
        <span className="avatar-circle">{initials(user.name || user.email)}</span>
      </button>
      {open && (
        <div className="menu usermenu-pop">
          <div className="usermenu-head">
            <span className="avatar-circle lg">{initials(user.name || user.email)}</span>
            <div style={{ minWidth: 0 }}>
              <div className="usermenu-name">{user.name || user.email.replace(/@.*/, '')}</div>
              <div className="usermenu-mail">{user.email}</div>
              <span className="rolebadge" style={{ marginTop: 6, display: 'inline-block' }}>{user.role}</span>
            </div>
          </div>
          <div className="menu-sep" />
          <button className="menu-item" onClick={logout}>Sign out</button>
        </div>
      )}
    </div>
  );
}
