import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { errorText } from '../ka';
import { Logo } from '../Logo';
import type { Me } from '../types';

export function SignIn({ onDone }: { onDone: (me: Me) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('შეიყვანეთ ელფოსტა და პაროლი.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.login(email.trim(), password);
      onDone(r.user ?? (await api.me()));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="signin">
      <header className="top">
        <div className="top-in">
          <span className="brand"><Logo height={18} /><span className="pn">ექსპერტიზა</span></span>
        </div>
      </header>
      <main>
        <form onSubmit={submit} noValidate>
          <div className="stack-s">
            <h1>შესვლა</h1>
            <p className="sub">იგივე ანგარიში, რაც VIN Central-ში.</p>
          </div>
          <div className="stack-s">
            <label className="label" htmlFor="email">ელფოსტა</label>
            <input
              id="email"
              className="field"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="stack-s">
            <label className="label" htmlFor="password">პაროლი</label>
            <input
              id="password"
              className="field"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && <p className="error-box" role="alert">{error}</p>}
          <button className="btn big" type="submit" disabled={busy}>
            {busy ? 'შესვლა…' : 'შესვლა'}
          </button>
        </form>
      </main>
    </div>
  );
}
