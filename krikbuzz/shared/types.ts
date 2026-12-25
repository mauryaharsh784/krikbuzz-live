export type ExtraType = 'wide' | 'noball' | null;
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';
export type Bucket = '0-5' | '6-10' | '11+';
export const BUCKETS: readonly Bucket[] = ['0-5', '6-10', '11+'];

export interface Player { id: string; name: string }
export interface Team { id: string; name: string; short: string; players: Player[] }

export interface ScoreSnapshot {
  runs: number; wickets: number; legalBalls: number;
  overs: string; runRate: number; target: number | null;
}

/** One persisted delivery. `over` is 1-based; `ball` counts every delivery in the over, legal or not. */
export interface Ball {
  type: 'ball';
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  inningsId: string;
  over: number;
  ball: number;
  battingTeam: string;
  striker: Player;
  nonStriker: Player;
  bowler: Player;
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  wicket: { type: WicketType; player: Player } | null;
  legal: boolean;
  timestamp: string;
  score: ScoreSnapshot;
  /** Batters at the crease after this delivery, striker first. */
  crease: Player[];
  inningsComplete: boolean;
  cycleResult: string | null;
  description: string;
  commentary: string | null;
  commentarySource: 'ai' | 'fallback';
}

export interface Leader { rank: number; userId: string; name: string; points: number; correct: number; total: number }
export interface ChatMessage {
  id: number; userId: string; name: string; text: string; createdAt: string;
  moderation: 'ai' | 'rules_only';
}
export interface OverRef { cycle: number; innings: 1 | 2; over: number }
export interface Summary { cycle: number; innings: 1 | 2; highlights: [string, string, string]; source: 'ai' | 'computed' }
export interface User { id: string; email: string; name: string; role: 'fan' | 'admin' }

export interface MatchDetail {
  id: string; title: string; simulated: true;
  teams: [Team, Team];
  cycle: number; innings: 1 | 2; oversPerInnings: number;
  lastSeq: number; lastResult: string | null;
  eligible: OverRef | null;
  balls: Ball[];
  summaries: Summary[];
}

export type ServerEvent =
  | Ball
  | { type: 'ready'; seq: number }
  | { type: 'hb'; seq: number; at: string }
  | { type: 'commentary'; seq: number; text: string }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard'; leaderboard: Leader[] }
  | { type: 'lock'; locked: OverRef; eligible: OverRef | null }
  | { type: 'summary'; summary: Summary };
