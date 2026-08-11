import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { Role, UserRow } from '../../api/types';
import { useToast } from '../../ui/Toast';
import { useAuth } from '../../auth/AuthContext';

const ROLE_HINT: Record<Role, string> = {
  superadmin: 'Full access, including deletions',
  admin: 'Everything except deletions',
  expert: 'Use the platform; no user management',
};

export function UsersPanel() {
  const toast = useToast();
  const { can, user: me } = useAuth();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', name: '', role: 'expert' as Role });

  const load = () => api.listUsers().then(setRows).catch((e) => toast.err(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createUser(form);
      toast.ok(`Created ${form.email}`);
      setForm({ email: '', password: '', name: '', role: 'expert' });
      setShowNew(false);
      load();
    } catch (e2) {
      toast.err(e2 instanceof ApiError ? e2.message : 'Could not create user.');
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(u: UserRow, role: Role) {
    try {
      await api.updateUser(u.id, { role });
      toast.ok(`${u.email} is now ${role}`);
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Update failed.');
    }
  }

  async function toggleActive(u: UserRow) {
    try {
      await api.updateUser(u.id, { isActive: !u.isActive });
      toast.ok(`${u.email} ${u.isActive ? 'disabled' : 'enabled'}`);
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Update failed.');
    }
  }

  async function remove(u: UserRow) {
    if (!confirm(`Delete ${u.email}? This cannot be undone.`)) return;
    try {
      await api.deleteUser(u.id);
      toast.ok(`Deleted ${u.email}`);
      load();
    } catch (e) {
      toast.err(e instanceof ApiError ? e.message : 'Delete failed.');
    }
  }

  return (
    <>
      <div className="section-title">
        <h2>Users <span className="muted">· {rows.length}</span></h2>
      </div>
      <div className="block">
        {!showNew ? (
          <button className="btn btn-primary btn-block" onClick={() => setShowNew(true)}>Add user</button>
        ) : (
          <form onSubmit={create}>
            <h4>New user</h4>
            <label className="field"><span>Email</span>
              <input type="email" required value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="field"><span>Name</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field"><span>Password (min 8)</span>
              <input type="password" required minLength={8} value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
            <label className="field"><span>Role</span>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                <option value="expert">expert — {ROLE_HINT.expert}</option>
                <option value="admin">admin — {ROLE_HINT.admin}</option>
                <option value="superadmin">superadmin — {ROLE_HINT.superadmin}</option>
              </select></label>
            <div className="actions" style={{ marginTop: 10 }}>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? <><span className="spin" /> Creating…</> : 'Create'}
              </button>
              <button className="btn ghost" type="button" onClick={() => setShowNew(false)}>Cancel</button>
            </div>
          </form>
        )}
      </div>

      {rows.map((u) => (
        <div className="block" key={u.id}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <b style={{ fontSize: 14 }}>{u.name || u.email}</b>
              {u.name && <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>}
            </div>
            {!u.isActive && <span className="status error">disabled</span>}
            {me?.id === u.id && <span className="status skipped">you</span>}
          </div>
          <div className="actions" style={{ marginTop: 10 }}>
            <select value={u.role} onChange={(e) => changeRole(u, e.target.value as Role)}>
              <option value="expert">expert</option>
              <option value="admin">admin</option>
              <option value="superadmin">superadmin</option>
            </select>
            <button className="btn ghost" onClick={() => toggleActive(u)}>
              {u.isActive ? 'Disable' : 'Enable'}
            </button>
            {can('superadmin') && me?.id !== u.id && (
              <button className="btn ghost danger" onClick={() => remove(u)}>Delete</button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
