import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { errorText } from '../ka';
import { Logo } from '../Logo';
import type { Me } from '../types';

/** Sign in with the VIN Central account (the platform's own sign-in and session). */
export function SignIn({ onDone }: { onDone: (me: Me) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    document.title = 'შესვლა · ექსპერტიზა';
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return setError('შეიყვანეთ ელფოსტა და პაროლი.');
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

  const field = (id: string, label: string, type: string, value: string, set: (v: string) => void, auto: string) => (
    <label className={`f-fl${value ? ' on' : ' rest'}`} htmlFor={id}>
      <span className="fb">
        <span className="fl">{label}</span>
        <input id={id} type={type} value={value} autoComplete={auto} aria-label={label} onChange={(e) => set(e.target.value)} />
      </span>
    </label>
  );

  return (
    <div className="si">
      <header className="a-hd">
        <div className="a-c a-hd-in">
          <span className="a-brand"><Logo height={18} /><span className="a-pn">ექსპერტიზა</span></span>
        </div>
      </header>
      <main className="si-main">
        <form className="si-box" onSubmit={submit} noValidate>
          <h1 className="a-h1">შესვლა</h1>
          <p className="a-lead">იგივე ანგარიში, რაც VIN Central-ში.</p>
          {field('email', 'ელფოსტა', 'email', email, setEmail, 'username')}
          {field('password', 'პაროლი', 'password', password, setPassword, 'current-password')}
          {error && <p className="si-err" role="alert"><Icon name="alert" size={16} />{error}</p>}
          <button className="a-btn pri full" type="submit" disabled={busy}>{busy ? 'შესვლა…' : 'შესვლა'}</button>
        </form>
      </main>
    </div>
  );
}
