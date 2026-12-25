import { useCallback, useEffect, useRef, useState } from 'react';
import { api, store } from './api.ts';
import { SequenceGate, backoffMs } from '../../shared/stream.ts';
import { eligibleAfter } from '../../shared/scorecard.ts';
import type { Ball, ChatMessage, Leader, MatchDetail, OverRef, ServerEvent, Summary } from '../../shared/types.ts';

export type Status = 'connecting' | 'live' | 'reconnecting' | 'offline';
export interface Live {
  match: MatchDetail | null; balls: Ball[]; chat: ChatMessage[] | null; leaders: Leader[] | null;
  eligible: OverRef | null; summaries: Summary[]; status: Status; cachedAt: string | null;
  recovered: number; error: string | null; retry: () => void; addChat: (m: ChatMessage) => void;
}

const MATCH = 'demo';
const mergeChat = (list: ChatMessage[], add: ChatMessage[]) =>
  [...new Map([...list, ...add].map((m) => [m.id, m])).values()].sort((a, b) => a.id - b.id).slice(-100);

export function useLive(): Live {
  const cached = useRef(store.get<{ match: MatchDetail; balls: Ball[]; at: string }>('snapshot'));
  const [match, setMatch] = useState<MatchDetail | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [chat, setChat] = useState<ChatMessage[] | null>(null);
  const [leaders, setLeaders] = useState<Leader[] | null>(null);
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [status, setStatus] = useState<Status>('connecting');
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [recovered, setRecovered] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const retry = useCallback(() => setEpoch((n: number) => n + 1), []);
  const addChat = useCallback((m: ChatMessage) => setChat((c: ChatMessage[] | null) => mergeChat(c ?? [], [m])), []);

  useEffect(() => {
    let stopped = false, ws: WebSocket | null = null, attempt = 0, timer = 0, heard = Date.now();
    let gate: SequenceGate | null = null, list: Ball[] = [], base: MatchDetail | null = null, connectedBefore = false, missed = 0;
    const early = new Map<number, string>(); // AI text that overtook its ball during a replay

    const publish = () => {
      setBalls(list);
      if (base) store.set('snapshot', { match: base, balls: list, at: new Date().toISOString() });
    };
    const side = () => {
      api<{ messages: ChatMessage[] }>(`/matches/${MATCH}/chat`).then((r) => !stopped && setChat((c: ChatMessage[] | null) => mergeChat(c ?? [], r.messages))).catch(() => {});
      api<{ leaderboard: Leader[] }>(`/matches/${MATCH}/leaderboard`).then((r) => !stopped && setLeaders(r.leaderboard)).catch(() => {});
    };
    const applyBall = (raw: Ball) => {
      const text = early.get(raw.seq);
      for (const seq of early.keys()) if (seq <= raw.seq) early.delete(seq);
      const b: Ball = text ? { ...raw, commentary: text, commentarySource: 'ai' } : raw;
      list = list.length && list[0]!.cycle !== b.cycle ? [b] : [...list, b];
      if (base) base = { ...base, cycle: b.cycle, innings: b.innings, lastSeq: b.seq, lastResult: b.cycleResult ?? base.lastResult };
      setMatch(base);
    };

    const later = () => {
      if (stopped) return;
      setStatus(navigator.onLine ? 'reconnecting' : 'offline');
      clearTimeout(timer);
      timer = window.setTimeout(gate ? open : init, backoffMs(attempt++));
    };

    const open = () => {
      if (stopped || !gate) return;
      missed = 0;
      heard = Date.now();
      const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${MATCH}&since=${gate.last}`);
      ws = sock;
      let replaying = true;
      sock.onmessage = (msg) => {
        if (sock !== ws) return;
        heard = Date.now();
        const e = JSON.parse(msg.data as string) as ServerEvent;
        if (e.type === 'ball') {
          const result = gate!.offer(e.seq);
          if (result === 'duplicate') return;
          if (result === 'gap') { attempt = 0; sock.close(); return; } // reconnect replays from gate.last
          applyBall(e);
          if (replaying && connectedBefore) missed++;
          publish();
        } else if (e.type === 'ready') {
          replaying = false;
          attempt = 0;
          if (e.seq < gate!.last) { gate = null; sock.close(); return; } // server history was reset
          setStatus('live');
          setCachedAt(null);
          if (connectedBefore) { setRecovered(missed); window.setTimeout(() => !stopped && setRecovered(0), 4000); side(); void refresh(); }
          connectedBefore = true;
        } else if (e.type === 'commentary') {
          if (list.some((b) => b.seq === e.seq)) { list = list.map((b) => (b.seq === e.seq ? { ...b, commentary: e.text, commentarySource: 'ai' as const } : b)); publish(); }
          else if (gate && e.seq > gate.last) early.set(e.seq, e.text);
        } else if (e.type === 'chat') addChat(e.message);
        else if (e.type === 'leaderboard') setLeaders(e.leaderboard);
        else if (e.type === 'summary') setSummaries((s: Summary[]) => [e.summary, ...s.filter((x) => x.cycle !== e.summary.cycle || x.innings !== e.summary.innings)].slice(0, 2));
      };
      sock.onclose = () => { if (sock === ws) later(); };
      sock.onerror = () => sock.close();
    };

    /** Text and highlights are not replayed by the socket, so fetch what a dropped connection missed. */
    const refresh = async () => {
      api<{ match: MatchDetail }>(`/matches/${MATCH}`).then((r) => !stopped && setSummaries(r.match.summaries)).catch(() => {});
      const first = list.find((b) => !b.commentary);
      if (!first) return;
      const r = await api<{ balls: Ball[] }>(`/matches/${MATCH}/balls?since=${first.seq - 1}`).catch(() => null);
      if (!r || stopped) return;
      const texts = new Map(r.balls.filter((b) => b.commentary).map((b) => [b.seq, b]));
      list = list.map((b) => texts.get(b.seq) ?? b);
      publish();
    };

    const init = async () => {
      try {
        const { match: m } = await api<{ match: MatchDetail }>(`/matches/${MATCH}`);
        if (stopped) return;
        base = { ...m, balls: [] };
        list = m.balls;
        gate = new SequenceGate(m.lastSeq);
        setMatch(base);
        setSummaries(m.summaries);
        setError(null);
        publish();
        side();
        open();
      } catch (e) {
        if (stopped) return;
        const snap = cached.current ?? store.get<{ match: MatchDetail; balls: Ball[]; at: string }>('snapshot');
        if (snap) { setMatch(snap.match); setBalls(snap.balls); setCachedAt(snap.at); }
        else setError((e as Error).message);
        later();
      }
    };

    // A silent socket (sleeping phone, dead NAT entry) is replaced; the server sends a heartbeat every second.
    const watchdog = window.setInterval(() => { if (ws && ws.readyState <= 1 && Date.now() - heard > 8000) ws.close(); }, 2000);
    const offline = () => { setStatus('offline'); setCachedAt(new Date(heard).toISOString()); ws?.close(); };
    const online = () => {
      attempt = 0;
      clearTimeout(timer);
      const old = ws; ws = null; old?.close(); // one socket at a time
      if (gate) open(); else void init();
    };
    // Returning to the tab should not wait out a long back-off.
    const visible = () => { if (document.visibilityState === 'visible' && navigator.onLine && gate && (!ws || ws.readyState > 1)) online(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    void init();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(watchdog);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
      const old = ws; ws = null; old?.close();
    };
  }, [epoch]);

  const last = balls[balls.length - 1];
  const eligible = match ? (last ? eligibleAfter(last, match.oversPerInnings) : match.eligible) : null;
  return { match, balls, chat, leaders, eligible, summaries, status, cachedAt, recovered, error, retry, addChat };
}
