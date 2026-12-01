import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, session } from '../api.js';

export default function ChangePassword() {
  const nav = useNavigate();
  const first = !!session.user?.mustChangePassword;
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (f.next.length < 8) return setError('Use at least 8 characters');
    if (f.next !== f.confirm) return setError('The new passwords do not match');
    setBusy(true);
    try {
      const r = await api('/auth/password', { method: 'POST', body: { current: f.current, next: f.next } });
      session.set(r.token, r.user);
      nav('/');
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <h2>{first ? 'Set your own password' : 'Change password'}</h2>
        {first && <p className="muted">You signed in with the shared first password. Choose a personal password to continue.</p>}
        <label>{first ? 'First password' : 'Current password'}<input type="password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} required autoFocus /></label>
        <label>New password<input type="password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} required /></label>
        <label>Repeat new password<input type="password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required /></label>
        {error && <div className="alert error">{error}</div>}
        <button className="btn primary full" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        <button type="button" className="btn ghost full" onClick={() => { session.clear(); nav('/login'); }}>Sign out</button>
      </form>
    </div>
  );
}
