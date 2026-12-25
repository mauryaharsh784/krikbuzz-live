import { useEffect, useRef, useState } from 'react';
import { LuLock, LuMic, LuSend, LuSparkles } from 'react-icons/lu';
import { buildCards } from '../../shared/scorecard.ts';
import { LuTarget, LuTrophy, LuMessageSquare } from 'react-icons/lu';
import { api } from './api.ts';
import { Empty, Skeleton } from './ui.tsx';
import { BUCKETS, type Bucket, type ChatMessage, type Leader, type OverRef, type User } from '../../shared/types.ts';
import type { Live } from './useLive.ts';

interface Mine { cycle: number; innings: number; over: number; bucket: Bucket; status: string; points: number | null; actualRuns: number | null }
type Auth = { user: User | null; signIn: () => void; toast: (text: string, bad?: boolean) => void };
const same = (a: OverRef, b: { cycle: number; innings: number; over: number }) => a.cycle === b.cycle && a.innings === b.innings && a.over === b.over;

export function Predict({ live, auth }: { live: Live; auth: Auth }) {
  const [mine, setMine] = useState<Mine[]>([]);
  const [busy, setBusy] = useState<Bucket | null>(null);
  const open = live.eligible;
  const key = open ? `${open.cycle}-${open.innings}-${open.over}` : '';
  const load = () => { if (auth.user) api<{ predictions: Mine[] }>('/matches/demo/predictions/me').then((r) => setMine(r.predictions)).catch(() => {}); };
  useEffect(() => { if (!auth.user) setMine([]); load(); }, [auth.user?.id, key, live.leaders]);
  if (!live.match) return <Skeleton />;
  const history = <Picks mine={mine} open={open} />;
  if (!open) return (
    <div className="predict">
      <div className="predict-head">
        <div className="kicker"><LuTarget size={16} /> Predictions <span className="state">Closed</span></div>
        <h3>Last over of the match</h3>
        <p>Predictions reopen when the next match starts.</p>
      </div>
      {history}
    </div>
  );
  const picked = mine.find((p) => same(open, p));
  const settled = mine.filter(p => p.status === 'resolved' && p.cycle === open.cycle);
  const recent = buildCards(live.balls).at(-1)?.overRuns.slice(-5) ?? [];
  const offline = live.status !== 'live';
  const last = live.balls.at(-1);
  // Known only while the over before it is being bowled.
  const left = last && last.innings === open.innings && last.cycle === open.cycle && last.over === open.over - 1 ? last.over * 6 - last.score.legalBalls : 0;
  const state = offline ? ['wait', 'Reconnecting'] : picked ? ['saved', 'Pick saved'] : left === 0 ? ['soon', 'Locks next ball'] : ['open', 'Open'];
  const submit = async (bucket: Bucket) => {
    if (!auth.user) return auth.signIn();
    setBusy(bucket);
    try {
      await api('/matches/demo/predictions', { innings: open.innings, over: open.over, cycle: open.cycle, bucket });
      auth.toast(`Locked in ${bucket} runs for over ${open.over}.`);
      load();
    } catch (e) { auth.toast((e as Error).message, true); } finally { setBusy(null); }
  };
  return (
    <div className="predict">
      <div key={key} className="predict-head">
        <div className="kicker"><LuTarget size={16} /> Next over <span className={`state ${state[0]}`}>{state[1]}</span></div>
        <h3>Runs in over {open.over}</h3>
        <p>Innings {open.innings}. {left > 0 ? `Locks after ${left} more legal ${left === 1 ? 'ball' : 'balls'}.` : 'Locks on the first delivery of the over.'}</p>
      </div>
      <div className="buckets" role="group" aria-label={`Predict runs in over ${open.over}`}>
        {BUCKETS.map((b) => (
          <button key={b} data-bucket={b} aria-pressed={picked?.bucket === b} disabled={offline || busy !== null || Boolean(picked)} onClick={() => submit(b)}>
            <b>{b}</b><span>{busy === b ? 'saving' : picked?.bucket === b ? <><LuLock size={11} aria-hidden /> your pick</> : 'runs'}</span>
          </button>
        ))}
      </div>
      <p className="hint">{offline ? 'Reconnect to make a prediction.' : picked ? 'Your pick is in. The next over opens when this one starts.' : `${auth.user ? '' : 'Sign in to play. '}Exact range 10 points, neighbouring range 3.`}</p>
      <div className="form-guide">
        <h4>Recent overs <small>Runs · * partial</small></h4>
        <div>{recent.map(o => <span key={o.over}><b>{o.runs}{o.wickets ? ' W' : ''}</b>Ov {o.over}{o.legalBalls < 6 ? '*' : ''}</span>)}</div>
      </div>
      {settled.length > 0 && <p className="record">This match · {settled.reduce((sum,p) => sum+(p.points ?? 0),0)} pts · {settled.filter(p=>p.points===10).length}/{settled.length} exact picks</p>}
      {history}
    </div>
  );
}

function Picks({ mine, open }: { mine: Mine[]; open: OverRef | null }) {
  if (!mine.length) return null;
  const outcome = (p: Mine): [string, string] =>
    p.status === 'resolved' ? [p.points === 10 ? 'exact' : p.points ? 'near' : 'miss', `+${p.points}`]
      : p.status === 'void' ? ['void', 'Void'] : open && same(open, p) ? ['waiting', 'Saved'] : ['waiting', 'In play'];
  return (
    <ul className="picks" aria-label="Your recent picks">{mine.map((p) => {
      const [kind, label] = outcome(p);
      return (
        <li key={`${p.cycle}-${p.innings}-${p.over}`}>
          <span>Over {p.over} <small>Match {p.cycle}, innings {p.innings}</small></span>
          <span>Picked <b>{p.bucket}</b>{p.status === 'resolved' && <small>{p.actualRuns} scored</small>}{p.status === 'void' && <small>over not completed</small>}</span>
          <strong className={`outcome ${kind}`}>{label}</strong>
        </li>
      );
    })}</ul>
  );
}

export function Leaderboard({ leaders, user, play }: { play: () => void;  leaders: Leader[] | null; user: User | null }) {
  if (!leaders) return <Skeleton rows={5} />;
  const me = leaders.find((l) => l.userId === user?.id);
  if (!leaders.length) return <div className="standings"><LuTrophy size={36} /><Empty title="No predictions scored yet" hint="The first points appear when a predicted over ends." /><button className="btn" onClick={play}>Make a prediction</button></div>;
  return (
    <>
    {leaders.length >= 3 && <div className="podium">{leaders.slice(0,3).map(l=><div key={l.userId}><b>#{l.rank}</b><strong>{l.name}</strong>{l.points} pts</div>)}</div>}
    {me && <p className="record">You are #{me.rank} of {leaders.length}{me.rank > 1 ? `, ${leaders[me.rank - 2]!.points - me.points} points behind #${me.rank - 1}` : ''}</p>}
    <table className="leaders">
      <thead><tr><th scope="col">#</th><th scope="col">Fan</th><th scope="col">Pts</th><th scope="col">Exact</th><th scope="col">Picks</th></tr></thead>
      <tbody>{leaders.map((l) => (
        <tr key={`${l.userId}-${l.rank}`} className={l.userId === user?.id ? 'me' : ''}><td>{l.rank}</td><th scope="row">{l.name}{l.userId === user?.id && <small>You</small>}</th><td><b>{l.points}</b></td><td>{l.correct}</td><td>{l.total}</td></tr>
      ))}</tbody>
    </table></>
  );
}

export function Chat({ live, auth }: { live: Live; auth: Auth }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useRef<HTMLOListElement | null>(null);
  const [mode,setMode] = useState('');
  useEffect(() => { api<{mode:string}>('/chat/status').then(r=>setMode(r.mode)).catch(()=>{}); }, [live.status]);
  const count = live.chat?.length ?? 0;
  const seen = useRef(false);
  const newest = live.chat?.at(-1);
  // Follow the conversation, unless the reader has scrolled up to older messages.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    if (!seen.current || newest?.userId === auth.user?.id || el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
    seen.current = true;
  }, [newest?.id]);
  const send = async (e: Event) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const r = await api<{ message: ChatMessage }>('/matches/demo/chat', { text });
      live.addChat(r.message);
      setText('');
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="talk">
      <div className="kicker"><LuMessageSquare size={16} /> Fan chat <span>{mode === 'basic' ? 'Basic filter' : mode === 'paused' ? 'Read only' : ''}</span></div>
      {!live.chat ? <Skeleton rows={4} /> : !count ? <Empty title="The stands are quiet" hint={mode === 'paused' ? 'Messages are paused until moderation is available.' : 'Start the conversation.'} /> : (
        <ol className="messages" ref={list} aria-label="Chat messages" aria-live="polite">
          {live.chat.map((m) => (
            <li key={m.id} className={m.userId === auth.user?.id ? 'me' : ''}>
              <p><i className="initial" aria-hidden="true">{m.name[0]?.toUpperCase()}</i><b>{m.name}</b><time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>{m.moderation === 'rules_only' && <small title="AI moderation was unavailable; only the basic filter checked this">basic filter</small>}</p>
              <span>{m.text}</span>
            </li>
          ))}
        </ol>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {text.length > 220 && <p className="hint count">{280 - text.length} characters left</p>}
      {mode === 'paused' ? <p className="hint" role="status">Chat paused. The host needs to configure moderation.</p> : auth.user ? (
        <form onSubmit={send} className="composer">
          <label htmlFor="chat-input" className="sr">Message</label>
          <input id="chat-input" value={text} maxLength={280} autoComplete="off" enterKeyHint="send" placeholder="Say something about the match" onChange={(e: any) => { setText(e.target.value); setError(''); }} />
          <button className="btn" disabled={busy || live.status !== 'live' || !text.trim()} aria-label="Send message"><LuSend size={18} aria-hidden /></button>
        </form>
      ) : <button className="btn wide" onClick={auth.signIn}>Sign in to chat</button>}
    </div>
  );
}

interface Turn { q: string; a: string | null; failed?: boolean }
const SUGGESTIONS = ['Who is the top scorer?', 'What is the current run rate?', 'How many boundaries?', 'What is the current partnership?', 'Runs in the last over?', 'Who has most wickets?'];

export function Ask({cycle}:{cycle:number}) {
  const [log, setLog] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState('');
  const list = useRef<HTMLDivElement | null>(null);
  const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  const busy = log.some((x) => x.a === null);
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [log]);
  const ask = async (q: string) => {
    if (!q.trim() || busy) return;
    setText(''); setNote('');
    setLog((l: Turn[]) => [...l, { q, a: null }].slice(-20));
    const done: Turn = await api<{ answer: string }>('/matches/demo/ask', { question: q }).then((r) => ({ q, a: r.answer })).catch((e: Error) => ({ q, a: e.message, failed: true }));
    setLog((l: Turn[]) => l.map((x) => (x.a === null ? done : x)));
  };
  const mic = useRef<any>(null);
  useEffect(() => () => mic.current?.abort?.(), []);
  const listen = () => {
    const r = new Recognition();
    mic.current = r; setNote('');
    r.lang = 'en-IN';
    r.onresult = (e: any) => void ask(e.results[0][0].transcript);
    r.onerror = (e: any) => { if (e?.error !== 'aborted') setNote(e?.error === 'not-allowed' ? 'Microphone access is blocked. Allow it in your browser, or type your question.' : 'Could not hear you. Type your question instead.'); };
    r.onend = () => setListening(false);
    setListening(true);
    try { r.start(); } catch { setListening(false); setNote('Microphone unavailable. Type your question instead.'); }
  };
  return (
    <div className="talk ask">
      <div className="kicker"><LuSparkles size={16}/> Ask match {cycle} {log.length > 0 && <button disabled={busy} onClick={()=>setLog([])}>Clear history</button>}</div>
      <div className="messages" ref={list} aria-live="polite">
        {!log.length && <div className="empty"><strong>What do you want to know?</strong><span>Answers come from this match's ball-by-ball record, never from guesswork.</span></div>}
        {log.map((x, i) => (
          <div key={i}><p className="question">{x.q}</p>{x.a === null ? <Skeleton rows={1} /> : <p className={x.failed ? 'answer failed' : 'answer'}>{x.a}</p>}</div>
        ))}
      </div>
      <div className="suggestions">{SUGGESTIONS.map((s) => <button key={s} onClick={() => ask(s)} disabled={busy}>{s}</button>)}</div>
      {note && <p className="error" role="alert">{note}</p>}
      <form className="composer" onSubmit={(e: Event) => { e.preventDefault(); void ask(text); }}>
        <label htmlFor="ask-input" className="sr">Ask about the match</label>
        <input id="ask-input" value={text} maxLength={300} autoComplete="off" enterKeyHint="send" placeholder={listening ? 'Listening' : 'Ask about this match'} onChange={(e: any) => setText(e.target.value)} />
        {Recognition && <button type="button" className={`btn ghost ${listening ? 'listening' : ''}`} onClick={listen} disabled={listening || busy} aria-label={listening ? 'Listening' : 'Ask by voice'}><LuMic size={18} aria-hidden /></button>}
        <button className="btn ai" disabled={busy || !text.trim()} aria-label="Ask"><LuSend size={18} aria-hidden /></button>
      </form>
    </div>
  );
}
