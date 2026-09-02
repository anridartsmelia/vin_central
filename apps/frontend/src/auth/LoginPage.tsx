import { useState } from 'react';
import { ApiError } from '../api/client';
import { useAuth } from './AuthContext';
import { Car } from '../ui/icons';

export function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await login(email.trim(), password);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="loginwrap">
      <form className="logincard" onSubmit={submit}>
        <div className="logo" style={{ justifyContent: 'center', marginBottom: 6 }}>
          <span className="mark"><Car size={18} /></span>
          <span className="brandname">VIN Central</span>
        </div>
        <p className="muted center" style={{ marginTop: 0, marginBottom: 20, fontSize: 14 }}>
          Sign in to continue
        </p>

        <label className="field">
          <span>Email</span>
          <input type="email" value={email} autoFocus autoComplete="username"
            onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required />
        </label>

        <label className="field">
          <span>Password</span>
          <input type="password" value={password} autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required />
        </label>

        {err && <div className="loginerr">{err}</div>}

        <button className="btn btn-primary btn-block btn-lg" type="submit" disabled={busy}>
          {busy ? <><span className="spin" /> Signing in…</> : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
