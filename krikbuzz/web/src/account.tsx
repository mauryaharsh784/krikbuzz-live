import { useEffect, useState } from 'react';
import { LuBell, LuBellOff, LuLogOut } from 'react-icons/lu';
import { api, store } from './api.ts';
import { Modal } from './ui.tsx';
import type { User } from '../../shared/types.ts';

export function AuthDialog({ onClose, onUser }: { onClose: () => void; onUser: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: any) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setError('');
    try {
      const r = await api<{ token: string; user: User }>(`/auth/${mode}`, form);
      store.set('token', r.token);
      onUser(r.user);
      onClose();
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <Modal title={mode === 'login' ? 'Sign in' : 'Create your account'} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {mode === 'signup' && <label>Name<input name="name" required minLength={2} maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={mode === 'signup' ? 8 : 1} maxLength={128} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn wide" disabled={busy}>{busy ? 'Please wait' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); }}>{mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}</button>
      </form>
    </Modal>
  );
}

const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export function AccountDialog({ user, onClose, onSignOut }: { user: User; onClose: () => void; onSignOut: () => void }) {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window;
  const [key, setKey] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!supported) return;
    api<{ publicKey: string | null }>('/push/key').then((r) => setKey(r.publicKey)).catch(() => {});
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setOn(Boolean(s))).catch(() => {});
  }, []);
  const toggle = async () => {
    setNote('');
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await api('/push/unsubscribe', { endpoint: existing.endpoint });
        await existing.unsubscribe();
        return setOn(false);
      }
      if ((await Notification.requestPermission()) !== 'granted') return setNote('Notifications are blocked in your browser settings.');
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(key!) });
      await api('/push/subscribe', sub.toJSON());
      setOn(true);
    } catch (e) { setNote((e as Error).message); }
  };
  return (
    <Modal title={user.name} onClose={onClose}>
      <div className="stack">
        <p className="hint">{user.email}{user.role === 'admin' ? ' · Admin' : ''}</p>
        {supported && key ? (
          <button className="btn ghost wide" onClick={toggle} aria-pressed={on}>{on ? <><LuBellOff size={18} aria-hidden /> Turn off wicket alerts</> : <><LuBell size={18} aria-hidden /> Alert me on wickets</>}</button>
        ) : <p className="hint">Wicket alerts are not available {supported ? 'on this server' : 'in this browser'}.</p>}
        {note && <p className="error" role="alert">{note}</p>}
        <button className="btn wide" onClick={() => { onSignOut(); onClose(); }}><LuLogOut size={18} aria-hidden /> Sign out</button>
      </div>
    </Modal>
  );
}
