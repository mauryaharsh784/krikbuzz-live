# Deployment
**No deployment has been made.** The Docker image and TLS database connection were checked locally ([TEST_REPORT.md](TEST_REPORT.md)).

Needs a host that keeps a long-running process and WebSockets (a container service or VM). Do not use short-lived serverless functions.

## Render and Neon
1. Create a Neon project (PostgreSQL 16) near your Render region. Copy the **direct** connection string, not the one whose host contains `-pooler`: the simulator and migrations hold session advisory locks, which a transaction pooler breaks. The server refuses a pooler host at startup.
2. Keep `?sslmode=require`. The certificate is verified; `channel_binding=require` is accepted and ignored.
3. Push this folder to a Git repository. If it is not the repository root, set `rootDir` in `render.yaml`.
4. In Render choose New, Blueprint, and select the repository. Enter the values it asks for: `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12+ characters), `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`. Render generates `JWT_SECRET` and sets `PORT`.
5. For wicket alerts run `npm run vapid` and add the two keys plus `VAPID_SUBJECT`.

Render terminates TLS, so the page is HTTPS and the browser connects to the same host over WSS. Migrations run at startup.

The simulator writes a ball every 2.5 s, day and night. That keeps a Neon compute awake, and `balls` grows by roughly 35,000 rows a day, because replay from sequence 0 is part of the API. Watch both against the plan's limits, or set `SIMULATOR_ENABLED=false` when the demo is not in use.

## Other container platforms (Railway, Fly.io or similar)
1. Push the folder to a Git repository.
2. Create a PostgreSQL 16 database (and Redis if running more than one instance).
3. Create a web service from the `Dockerfile`.
4. Set `DATABASE_URL` (add `?sslmode=require` if the provider requires TLS; `sslmode=no-verify` for self-signed, less safe), `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NODE_ENV=production`, `TRUST_PROXY=1`, the `LLM_*` variables and optionally the `VAPID_*` pair.
5. Health check path: `/api/health`. Terminate TLS at the platform (push and PWA need HTTPS).

## VM
`docker compose up -d --build` behind Caddy or nginx with TLS and WebSocket upgrade headers.

## Verify
```bash
curl https://HOST/api/health            # {"status":"ok"}
curl https://HOST/api/matches           # lastSeq grows between two calls
node scripts/loadtest.ts https://HOST 50 150
```
Remote latency figures need the client and server clocks synchronised.

## Free tiers
Free web services commonly sleep when idle, which stops the simulator. Render documents a 15-minute idle spin-down, about a minute to wake, and a 30-day expiry for free Postgres. Check current terms. For an always-live demo, use an always-on instance.

## LLM volume
One commentary call per ball is about 35,000 calls a day at 2.5 s, plus moderation. Check the provider's quota; over quota, jobs wait and retry for up to an hour, and balls keep their factual description meanwhile.
