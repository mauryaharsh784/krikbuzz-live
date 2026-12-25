import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LuActivity, LuMessageSquare, LuMoon, LuShield, LuSparkles, LuSun, LuTarget, LuTrophy, LuUser, LuWifi, LuWifiOff, LuRefreshCw } from 'react-icons/lu';
import { api, store } from './api.ts';
import { useLive } from './useLive.ts';
import { Scoreboard, MatchTabs } from './match.tsx';
import { Ask, Chat, Leaderboard, Predict } from './fan.tsx';
import { AccountDialog, AuthDialog } from './account.tsx';
import { Admin } from './admin.tsx';
import { Skeleton, Tabs } from './ui.tsx';
import { buildCards } from '../../shared/scorecard.ts';
import type { User } from '../../shared/types.ts';

type Section = 'live' | 'predict' | 'leaders' | 'chat' | 'ai';
const NAV: [Section, string, typeof LuActivity][] = [['live', 'Live', LuActivity], ['predict', 'Predict', LuTarget], ['leaders', 'Leaderboard', LuTrophy], ['chat', 'Chat', LuMessageSquare], ['ai', 'AI', LuSparkles]];
const STATUS = { live: ['Live', LuWifi], connecting: ['Connecting', LuRefreshCw], reconnecting: ['Reconnecting', LuRefreshCw], offline: ['Offline', LuWifiOff] } as const;

function useDesktop(): boolean {
  const query = matchMedia('(min-width: 960px)');
  const [wide, setWide] = useState(query.matches);
  useEffect(() => { const f = () => setWide(query.matches); query.addEventListener('change', f); return () => query.removeEventListener('change', f); }, []);
  return wide;
}

function App() {
  const live = useLive();
  const desktop = useDesktop();
  const [route, setRoute] = useState(location.pathname);
  const [section, setSection] = useState<Section>('live');
  const [side, setSide] = useState<Exclude<Section, 'live'>>('predict');
  const [user, setUser] = useState<User | null>(null);
  const [dialog, setDialog] = useState<'auth' | 'account' | null>(null);
  const [toast, setToast] = useState<{ text: string; bad: boolean; id: number } | null>(null);
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'dark');

  useEffect(() => { if (store.get('token')) api<{ user: User }>('/auth/me').then((r) => setUser(r.user)).catch((e) => { if (e.status === 401) store.del('token'); }); }, []);
  useEffect(() => { const f = () => setRoute(location.pathname); addEventListener('popstate', f); return () => removeEventListener('popstate', f); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; store.set('theme', theme); document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101c2c' : '#ffffff'); }, [theme]);
  // iOS overlays the keyboard instead of resizing the page, so size chat and Ask from the visible area.
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const fit = () => {
      if (Math.abs(v.scale - 1) > 0.01) return; // pinch zoom, not a keyboard
      const root = document.documentElement, up = window.innerHeight - v.height > 120;
      if (up) { root.dataset.keyboard = ''; root.style.setProperty('--vh', `${v.height}px`); scrollTo(0, 0); }
      else { delete root.dataset.keyboard; root.style.removeProperty('--vh'); }
    };
    v.addEventListener('resize', fit);
    return () => v.removeEventListener('resize', fit);
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast?.id]);

  const go = (path: string) => (e: Event) => { e.preventDefault(); history.pushState(null, '', path); setRoute(path); setSection('live'); };
  const auth = { user, signIn: () => setDialog('auth'), toast: (text: string, bad = false) => setToast({ text, bad, id: Date.now() }) };
  const [statusText, StatusIcon] = STATUS[live.status];
  const card = buildCards(live.balls).at(-1);
  const panel = (s: Exclude<Section, 'live'>) =>
    s === 'predict' ? <Predict live={live} auth={auth} /> : s === 'leaders' ? <Leaderboard play={() => {setSection('predict'); setSide('predict');}} leaders={live.leaders} user={user} /> : s === 'chat' ? <Chat live={live} auth={auth} /> : <Ask key={live.match?.cycle} cycle={live.match?.cycle ?? 1} />;

  return (
    <>
      <a className="skip" href="#content">Skip to match</a>
      <header className="top">
        <a href="/" onClick={go('/')} className="brand" aria-label="Krikbuzz Live home">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M13 5 8 13h4l-1 6 5-8h-4z" fill="currentColor" /></svg>
          <span>Krikbuzz<b>Live</b></span>
        </a>
        <nav aria-label="Primary">
          <a href="/" onClick={go('/')} aria-current={route === '/' ? 'page' : undefined} className="match-link">Match centre</a>
          {user?.role === 'admin' && <a href="/admin" onClick={go('/admin')} aria-current={route === '/admin' ? 'page' : undefined}><LuShield size={16} aria-hidden /> Admin</a>}
        </nav>
        <span className={`conn ${live.status}`} role="status" data-testid="connection"><StatusIcon size={14} aria-hidden /><span>{statusText}</span></span>
        <button className="icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>{theme === 'dark' ? <LuSun size={20} /> : <LuMoon size={20} />}</button>
        <button className={`icon user ${user ? 'in' : ''}`} onClick={() => setDialog(user ? 'account' : 'auth')} aria-label={user ? `Account: ${user.name}` : 'Sign in'}>
          {user ? <span aria-hidden="true">{user.name[0]!.toUpperCase()}</span> : <LuUser size={20} />}
        </button>
      </header>

      {live.cachedAt && <p className="banner warn" role="status">Offline. Showing the scorecard last updated {new Date(live.cachedAt).toLocaleString()}.</p>}
      {!live.cachedAt && live.status === 'reconnecting' && <p className="banner warn">Connection lost. Reconnecting and recovering missed balls.</p>}
      {live.recovered > 0 && live.status === 'live' && <p className="banner ok" role="status">Back live. Recovered {live.recovered} missed {live.recovered === 1 ? 'delivery' : 'deliveries'}.</p>}

      {route === '/admin' ? <Admin user={user} signIn={auth.signIn} toast={auth.toast} /> : (
        <main id="content" className={`centre section-${section}`}>
          {live.error && !live.match ? (
            <div className="empty"><strong>The match centre could not load</strong><span>{live.error}</span><button className="btn" onClick={live.retry}>Try again</button></div>
          ) : !live.match ? <Skeleton rows={8} /> : desktop ? (
            <>
              <Scoreboard match={live.match} balls={live.balls} />
              <div className="columns">
                <MatchTabs match={live.match} balls={live.balls} summaries={live.summaries} />
                <aside className="panel" aria-label="Fan zone">
                  <Tabs id="side" label="Fan zone" value={side} onChange={setSide} items={[['predict', 'Predict'], ['leaders', 'Leaderboard'], ['chat', 'Chat'], ['ai', 'Ask AI']]} />
                  <div role="tabpanel" aria-labelledby={`side-${side}`} className="panel-body">{panel(side)}</div>
                </aside>
              </div>
            </>
          ) : section === 'live' ? (
            <>
              <Scoreboard match={live.match} balls={live.balls} />
              <MatchTabs match={live.match} balls={live.balls} summaries={live.summaries} />
            </>
          ) : (
            <>
              {card && <button className="compact" onClick={() => setSection('live')}><span>{live.match.teams.find((t) => t.id === card.battingTeam)!.short}</span><b>{card.runs}/{card.wickets}</b><span>{card.overs} ov</span><span>RR {card.runRate.toFixed(2)}</span></button>}
              <section className="mobile-panel" aria-label={NAV.find((n) => n[0] === section)![1]}>
                <h2 className="sr">{NAV.find((n) => n[0] === section)![1]}</h2>{panel(section)}
              </section>
            </>
          )}
        </main>
      )}

      {route !== '/admin' && !desktop && (
        <nav className="bottom" aria-label="Sections">
          {NAV.map(([key, name, Icon]) => (
            <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => { setSection(key); scrollTo(0, 0); }}><Icon size={20} aria-hidden /><span>{name}</span></button>
          ))}
        </nav>
      )}
      <p className="disclaimer">Simulated cricket for demonstration. Teams and players are fictional.</p>
      {toast && <div className={`toast ${toast.bad ? 'bad' : ''}`} role={toast.bad ? 'alert' : 'status'}>{toast.text}</div>}
      {dialog === 'auth' && <AuthDialog onClose={() => setDialog(null)} onUser={setUser} />}
      {dialog === 'account' && user && <AccountDialog user={user} onClose={() => setDialog(null)} onSignOut={() => { store.del('token'); setUser(null); }} />}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
if ('serviceWorker' in navigator) addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
