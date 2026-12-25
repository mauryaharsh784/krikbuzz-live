# Architecture

```
Browser ──HTTP──▶ Express ──▶ PostgreSQL (source of truth)
   ▲                             ▲
   └────WebSocket── Hub ◀── Bus (in-process or Redis Pub/Sub) ◀── Simulator / API
                                 Job worker ──▶ LLM provider
```
One Node process serves the built frontend, API and `/ws`.

## Layout
| Path | Role |
|---|---|
| `shared/` | wire types, scorecard derivation, client sequence gate |
| `server/domain/` | pure cricket, prediction and statistics rules |
| `server/services/` | transactions, simulator, moderation, AI, auth, push |
| `server/realtime/hub.ts` | WebSocket subscriptions and replay |
| `server/http/app.ts` | routes, validation, authorization |
| `web/src/` | React UI |

## One delivery
1. Lock the match row (`FOR UPDATE`).
2. Apply the pure engine, assign `seq = last_seq + 1`.
3. Insert the ball and commentary job, update innings and match state, settle predictions, write the summary.
4. Commit, then publish. Nothing is broadcast before it is stored.

## Replay without races
Each client has a cursor. A published ball is sent directly only if it is exactly `cursor + 1` and no
catch-up is running. Otherwise it raises a target, and a single loop reads `seq > cursor` from the
database until the target is reached. The client joins the room before the first read, so no publish
can fall in between. There is no event buffer to overflow. A one-second reconciliation against
`matches.last_seq` repairs lost Pub/Sub messages. An instance delivers its own events directly and ignores
their echo from Redis, so a Redis outage only delays balls, and drops chat and leaderboard updates, on the other instances.

## Browser state
The scoreboard is a pure function of the ordered balls of the current cycle. First load fetches them
(`GET /api/matches/demo`) then subscribes from `lastSeq`; reconnect subscribes from the last applied
sequence. A gap closes the socket and replays; duplicates are ignored.

## Simulator ownership
An instance auto-plays only while holding `pg_try_advisory_lock` on a dedicated connection, and writes
on that same connection. If it dies, a standby takes over within about a second. The row lock and
`UNIQUE (match_id, seq)` protect integrity even when an admin triggers balls from another instance.

## AI
Commentary and summary rewrites are database jobs claimed with `FOR UPDATE SKIP LOCKED`, with a 30 s
lease, exponential backoff and four attempts. A 429 from the provider pauses the worker without using an attempt. Jobs older than an hour expire. Newest balls go first.

## Cricket conventions
- Innings are 1 or 2 within a cycle; overs are 1-based. The scoreboard's "4.5" means four complete overs and five legal balls.
- A cycle is one two-innings match. `seq` never resets. Innings ID: `c<cycle>-i<innings>`.
- 10 wickets, the over limit, or a passed target ends an innings. Ties stay ties.
- Simplifications: no free hit, byes, leg byes or penalty runs; a new batter takes the dismissed batter's end; a bowler quota of `ceil(overs/5)`.
- `OVERS_PER_INNINGS` is fixed when the match is first created.

## Predictions
The eligible over is the next one with no delivery, including wides and no-balls. In the last over of
innings 1, it is innings 2 over 1. In the last over of a match nothing is open. Exact bucket 10 points, adjacent 3, otherwise 0.
**Incomplete overs** (all out or target reached) and overs never bowled are void: no points, not counted.
Ties on the board: points, then correct picks, then fewer picks, then earlier account.
