# Release 25 December 2026

## Fixed
- Predictions: during the last over of a match the page offered an over the server always refused. It now shows predictions as closed.
- "Required run rate" was answered with the current run rate. Ask also read the score before waiting for the model, so a slow model gave an old answer.
- After a wicket, the partnership left out the incoming batter.
- Commentary checks accepted figures from the over or score ("one run" in over 1), the wrong dismissal type and swapped batter and bowler.
- Gemini's own filter would have turned abusive chat into 503 instead of 422. A clear rejection with an unknown category did the same.
- Running out of provider quota used up a ball's attempts within about 30 seconds, so it never got commentary. Jobs now wait.
- Redis: an unreachable or silent server could stall chat. During an outage chat, leaderboard and commentary events were lost even on the same instance.
- WebSocket: a client ahead of a reset match never resynchronised. Highlights missed while disconnected are now fetched.
- Docker: `server/.env` would have been copied into the image.
- Login attempts that changed the email each time were not limited.
- A half-open database connection could hang the simulator.

## Changed
- Statistics use new charts with axes, tooltips, wicket marks, keyboard reading and a table, with no inner scrollbar.
- Clearer commentary hierarchy, over summaries, prediction states, leaderboard position, chat and Ask.
- Basic chat filter covers Hindi and Hinglish.
- Ask understands more questions: required rate, who is batting or bowling, last wicket, first innings.
- Production refuses `MODERATION_FAIL_MODE=rules`, the example `JWT_SECRET`, half-set variable groups and a Neon `-pooler` host.
- Added `render.yaml`.

# Earlier: match centre update · 24 December 2026

The new score panel displays the current over including extra deliveries. The first innings projection assumes the same scoring rate over the scheduled overs. The second innings displays the actual chase equation. Recent over totals marked with an asterisk are partial. Statistics show cumulative runs and separate per-over totals.

The Ask panel resets on a new simulated match and ignores previous-match highlights. A generated rewrite previously turned a 4/0 score into 0/4. Match Q&A now renders the server statistics directly, including summaries. The same simulated bad provider returned the correct displayed result on retest. Free-form questions may still use the LLM for intent classification. Ball commentary and innings highlights are separate background jobs.

For a local demo, npm run demo enables the labelled basic chat filter if moderation cannot run. Use npm start with a configured LLM and closed moderation for evaluation. GET /api/chat/status reports the configured mode. It does not test provider availability.

The dated reports in the project root describe the original build. The release logs in this folder cover the updated build. Browser tests used Chromium, integration tests used local PostgreSQL and Redis and a simulated LLM. Real provider, public network, device push and microphone checks remain deployment tasks.
