import { useEffect, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import type { Role, UserRow } from '../../legacy/vc/api/types';
import { useToast } from '../../legacy/vc/ui/Toast';
import { useAuth } from '../../legacy/vc/auth/AuthContext';
import { useT, useTp } from '../../kit/i18n';

/* i18n:keys */
const ROLE_HINT: Record<Role, string> = {
  superadmin: 'Full access, including deletions',
  admin: 'Everything except deletions',
  expert: 'Use the platform; no user management',
};
const ROLE_LABEL: Record<Role, string> = { superadmin: 'superadmin', admin: 'admin', expert: 'expert' };
/* i18n:end */

export function UsersPanel() {
  const t = useT();
  const tp = useTp();
  const toast = useToast();
  const { can, user: me } = useAuth();
  const [rows, setRows] = useState<UserRow[] | null>(null);
  // fefix1: a failed load is said (with Try again); it used to read "Users · 0" with an English toast.
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', name: '', role: 'expert' as Role });

  const load = () => {
    setLoadErr(null);
    return api.listUsers().then((r) => setRows(r), (e) => { setRows(null); setLoadErr(e); });
  };
  const fail = (e: unknown, fallback: string) => toast.err(errorText(e, { en: fallback, ka: fallback }));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createUser(form);
      toast.ok(tp('Created {email}', { email: form.email }));
      setForm({ email: '', password: '', name: '', role: 'expert' });
      setShowNew(false);
      load();
    } catch (e2) {
      fail(e2, t('Could not create user.'));
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(u: UserRow, role: Role) {
    if (me?.id === u.id) return; // never your own role (the control is disabled too)
    try {
      await api.updateUser(u.id, { role });
      toast.ok(tp('{email} is now {role}', { email: u.email, role: t(ROLE_LABEL[role]) }));
      load();
    } catch (e) {
      fail(e, t('Update failed.'));
    }
  }

  async function toggleActive(u: UserRow) {
    if (me?.id === u.id && u.isActive) return; // never switch yourself off (the control is disabled too)
    try {
      await api.updateUser(u.id, { isActive: !u.isActive });
      toast.ok(tp(u.isActive ? '{email} is switched off' : '{email} is switched on', { email: u.email }));
      load();
    } catch (e) {
      fail(e, t('Update failed.'));
    }
  }

  async function remove(u: UserRow) {
    if (!confirm(tp('Delete {email}? This cannot be undone.', { email: u.email }))) return;
    try {
      await api.deleteUser(u.id);
      toast.ok(tp('Deleted {email}', { email: u.email }));
      load();
    } catch (e) {
      fail(e, t('Delete failed.'));
    }
  }

  return (
    <>
      <div className="section-title">
        <h2>{t('Users')} {rows && <span className="muted">· {rows.length}</span>}</h2>
      </div>
      {loadErr != null && <LoadFailed what={t('the user list')} error={loadErr} onRetry={load} />}
      {rows == null && loadErr == null && <div className="empty"><span className="spin" /> {t('Loading…')}</div>}
      <div className="block">
        {!showNew ? (
          <button className="btn btn-primary btn-block" onClick={() => setShowNew(true)}>{t('Add user')}</button>
        ) : (
          <form onSubmit={create}>
            <h4>{t('New user')}</h4>
            <label className="field"><span>{t('Email')}</span>
              <input type="email" required value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="field"><span>{t('Name')}</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field"><span>{t('Password (at least 8 characters)')}</span>
              <input type="password" required minLength={8} value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
            <label className="field"><span>{t('Role')}</span>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                <option value="expert">{t('expert')} — {t(ROLE_HINT.expert)}</option>
                <option value="admin">{t('admin')} — {t(ROLE_HINT.admin)}</option>
                {can('superadmin') && <option value="superadmin">{t('superadmin')} — {t(ROLE_HINT.superadmin)}</option>}
              </select></label>
            <div className="actions" style={{ marginTop: 10 }}>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? <><span className="spin" /> {t('Creating…')}</> : t('Create')}
              </button>
              <button className="btn ghost" type="button" onClick={() => setShowNew(false)}>{t('Cancel')}</button>
            </div>
          </form>
        )}
      </div>

      {(rows ?? []).map((u) => {
        // fefix1: an admin cannot demote or switch off their own account here (they could lock themselves out).
        const self = me?.id === u.id;
        return (
        <div className="block" key={u.id}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <b style={{ fontSize: 14 }}>{u.name || u.email}</b>
              {u.name && <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>}
            </div>
            {!u.isActive && <span className="status error">{t('switched off')}</span>}
            {me?.id === u.id && <span className="status skipped">{t('you')}</span>}
          </div>
          <div className="actions" style={{ marginTop: 10 }}>
            {/* Only a superadmin may grant (or take away) superadmin; the backend enforces it too. */}
            <select aria-label={tp('Role of {email}', { email: u.email })} value={u.role} onChange={(e) => changeRole(u, e.target.value as Role)}
              disabled={self || (u.role === 'superadmin' && !can('superadmin'))}
              aria-describedby={self ? `self-note-${u.id}` : undefined}>
              <option value="expert">{t('expert')}</option>
              <option value="admin">{t('admin')}</option>
              {(can('superadmin') || u.role === 'superadmin') && <option value="superadmin">{t('superadmin')}</option>}
            </select>
            <button className="btn ghost" onClick={() => toggleActive(u)} disabled={self && u.isActive}
              aria-describedby={self ? `self-note-${u.id}` : undefined}>
              {u.isActive ? t('Switch off') : t('Switch on')}
            </button>
            {can('superadmin') && !self && (
              <button className="btn ghost danger" onClick={() => remove(u)}>{t('Delete')}</button>
            )}
          </div>
          {self && (
            <p id={`self-note-${u.id}`} className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
              {t('This is your own account: another administrator changes its role or switches it off.')}
            </p>
          )}
        </div>
        );
      })}
    </>
  );
}
