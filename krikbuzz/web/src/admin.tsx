import { useEffect, useState } from 'react';
import { api } from './api.ts';
import { Empty, Skeleton } from './ui.tsx';
import type { Ball, User } from '../../shared/types.ts';

interface AdminStatus {
  matches: { id: string; cycle: number; lastSeq: number; updatedAt: string }[];
  jobs: { status: string; count: number }[];
  jobFailures: { kind: string; attempts: number; error: string }[];
  moderation: { category: string; layer: string; at: string }[];
  websockets: number; redis: string; llmConfigured: boolean; moderationFailMode: string; uptimeSeconds: number;
  simulator: { owner: boolean; ticks: number; errors: number; lastTickAt: string | null };
}
const wicket = { runsBat: 0, extras: 0, extraType: null, wicket: 'bowled' };
const wide = { runsBat: 0, extras: 1, extraType: 'wide', wicket: null };

export function Admin({ user, signIn, toast }: { user: User | null; signIn: () => void; toast: (t: string, bad?: boolean) => void }) {
  const [data, setData] = useState<AdminStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api<AdminStatus>('/admin/status').then((d) => { setData(d); setError(''); }).catch((e: Error) => setError(e.message));
  useEffect(() => {
    if (user?.role !== 'admin') return;
    void load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [user?.id]);
  if (!user) return <main className="admin"><Empty title="Admin sign-in required" /><button className="btn" onClick={signIn}>Sign in</button></main>;
  if (user.role !== 'admin') return <main className="admin"><Empty title="Admin access required" hint="This account is a fan account." /></main>;
  const simulate = async (body: object) => {
    setBusy(true);
    try {
      const r = await api<{ balls: Ball[] }>('/matches/demo/simulate', body);
      toast(`Bowled ${r.balls.length}: sequence ${r.balls[0]!.seq} to ${r.balls[r.balls.length - 1]!.seq}.`);
      await load();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  if (!data) return <main className="admin">{error ? <p className="error" role="alert">{error}</p> : <Skeleton rows={6} />}</main>;
  const row = (k: string, v: unknown) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>;
  return (
    <main className="admin">
      <h1>Match control</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="admin-grid">
        <section className="panel"><h2>Match</h2><dl>{data.matches.flatMap((m) => [row('ID', m.id), row('Cycle', m.cycle), row('Latest sequence', m.lastSeq), row('Updated', new Date(m.updatedAt).toLocaleTimeString())])}</dl>
          <div className="actions">
            <button className="btn" disabled={busy} onClick={() => simulate({ count: 1 })}>Bowl 1 ball</button>
            <button className="btn ghost" disabled={busy} onClick={() => simulate({ count: 6 })}>Bowl 6</button>
            <button className="btn ghost" disabled={busy} onClick={() => simulate({ delivery: wicket })}>Force wicket</button>
            <button className="btn ghost" disabled={busy} onClick={() => simulate({ delivery: wide })}>Force wide</button>
          </div></section>
        <section className="panel"><h2>Simulator and sockets</h2><dl>
          {row('This instance owns play', data.simulator.owner ? 'Yes' : 'No')}{row('Ticks', data.simulator.ticks)}{row('Errors', data.simulator.errors)}
          {row('Last tick', data.simulator.lastTickAt ? new Date(data.simulator.lastTickAt).toLocaleTimeString() : 'none')}{row('WebSocket connections', data.websockets)}</dl></section>
        <section className="panel"><h2>Health</h2><dl>
          {row('Uptime', `${data.uptimeSeconds}s`)}{row('Redis', data.redis)}{row('LLM provider', data.llmConfigured ? 'Configured' : 'Not configured')}{row('Moderation if LLM fails', data.moderationFailMode)}</dl></section>
        <section className="panel"><h2>AI text jobs</h2>{data.jobs.length ? <dl>{data.jobs.map((j) => row(j.status, j.count))}</dl> : <Empty title="Queue is empty" />}
          {data.jobFailures.map((f, i) => <p key={i} className="hint">{f.kind}: {f.error} ({f.attempts} attempts)</p>)}</section>
        <section className="panel"><h2>Rejected messages</h2>{data.moderation.length ? <dl>{data.moderation.map((m, i) => <div key={i}><dt>{m.category} ({m.layer})</dt><dd>{new Date(m.at).toLocaleTimeString()}</dd></div>)}</dl> : <Empty title="Nothing rejected" />}</section>
      </div>
    </main>
  );
}
