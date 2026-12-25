# API
JSON everywhere. Auth: `Authorization: Bearer <token>`. Errors: `{"error":{"code","message"}}`.

| Method and path | Auth | Body | Success |
|---|---|---|---|
| GET `/api/health` | none | | 200 `{"status":"ok"}` |
| GET `/api/ready` | none | | 200 when the database answers |
| POST `/api/auth/signup` | none | `{email,password(8-128),name(2-40)}` | 201 `{token,user}` |
| POST `/api/auth/login` | none | `{email,password}` | 200 `{token,user}` |
| GET `/api/auth/me` | user | | `{user}` |
| GET `/api/matches` | none | | `{matches:[...]}` |
| GET `/api/matches/:id` | none | | `{match}` snapshot with current-cycle balls |
| GET `/api/matches/:id/balls?since=N` | none | | `{balls:[...]}` all with seq > N, ascending |
| POST `/api/matches/:id/predictions` | user | `{innings,over,bucket,cycle?}` | 201 `{prediction}`; 409 locked or duplicate |
| GET `/api/matches/:id/predictions/me` | user | | last 10 and the eligible over |
| GET `/api/matches/:id/leaderboard` | none | | `{leaderboard:[{rank,userId,name,points,correct,total}]}` |
| GET `/api/matches/:id/chat` | none | | `{messages}` last 50 |
| POST `/api/matches/:id/chat` | user | `{text(1-280)}` | 201 `{message}`; 422 rejected; 429 over 5 per 10 s; 503 moderation unavailable |
| POST `/api/matches/:id/ask` | optional | `{question(1-300)}` | `{answer}`; 20 per minute |
| POST `/api/matches/:id/simulate` | admin | `{count?:1-30, delivery?}` | `{balls}` |
| GET `/api/admin/status` | admin | | operational counters |
| GET `/api/push/key` | none | | `{publicKey}` or null |
| POST `/api/push/subscribe`, `/unsubscribe` | user | subscription / `{endpoint}` | |

`delivery`: `{runsBat, extras, extraType: "wide"|"noball"|null, wicket: "bowled"|"caught"|"lbw"|"run_out"|"stumped"|null}`.
401 means no valid token; 403 means a fan called an admin route.

## WebSocket `/ws?matchId=demo&since=N`
Without `since`, live only. Server to client:
- `ball`: `{type:"ball",seq,matchId,cycle,innings,inningsId,over,ball,battingTeam,striker,nonStriker,bowler,runsBat,extras,extraType,wicket,legal,timestamp,score,crease,inningsComplete,cycleResult,description,commentary,commentarySource}`
- `ready {seq}` after the first replay; `hb {seq,at}` every second
- `commentary {seq,text}`, `chat {message}`, `leaderboard {leaderboard}`, `lock {locked,eligible}`, `summary {summary}`

Close codes: 1008 bad request or unknown match, 1011 server error, 1013 busy.
