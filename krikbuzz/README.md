# Krikbuzz Live
See [release notes](docs/RELEASE.md) for the latest changes and [test report](TEST_REPORT.md) for what was verified.

A real-time match centre for a **simulated** cricket match: live score, commentary, scorecard,
next-over predictions, leaderboard, fan chat and grounded "Ask the Match", with reconnect replay.
Teams and players are fictional.

## Updating an existing installation on Windows
Keep your existing local .env private and copy it into the extracted krikbuzz folder.
Stop the previous server with Ctrl+C. From the folder containing package.json run:

```powershell
npm ci
npm run build
npm run demo
```

Open http://localhost:3000 or the PORT set in .env. The demo command allows a labelled
basic chat filter during AI outages. For assessment use npm start with MODERATION_FAIL_MODE=closed,
LLM_PROVIDER, LLM_API_KEY and LLM_MODEL configured. Restart after changing .env.
Use a separate disposable TEST_DATABASE_URL for integration and browser tests. They reset the public schema.

## Requirements
Node.js 24.7 or newer (for built-in Argon2id and TypeScript execution), PostgreSQL 16, and Redis 7 (optional for one instance; needed for tests).

## Run locally
```bash
createuser krik --pwprompt          # or use any existing role
createdb -O krik krikbuzz
npm ci
cp .env.example .env                # set DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm run build
npm start                           # migrates, seeds the "demo" match, serves http://localhost:3000
```
`npm run migrate` and `npm run seed` are also available on their own. Admin page: `/admin`.

## Run with Docker
```bash
export POSTGRES_PASSWORD=$(openssl rand -hex 16) JWT_SECRET=$(openssl rand -hex 32)
docker compose up --build           # instances on :3000 and :3001
```

## Enable AI
Set `LLM_PROVIDER` (`gemini`, `groq` or `openrouter`), `LLM_API_KEY` and `LLM_MODEL` together. Without them:
- commentary shows the factual ball description;
- Ask the Match still answers from computed statistics;
- **chat returns 503** unless `MODERATION_FAIL_MODE=rules`, which production refuses.

## Deploy
[`render.yaml`](render.yaml) and [DEPLOYMENT.md](DEPLOYMENT.md) cover Render with Neon PostgreSQL. Nothing has been deployed yet.

## Test
```bash
createdb -O krik krikbuzz_test      # the tests DROP and recreate its public schema
export TEST_DATABASE_URL=postgres://krik:PASSWORD@localhost:5432/krikbuzz_test
npm run typecheck && npm test
npm run build && npm run test:e2e   # needs `npx playwright install chromium`, or set CHROME_PATH
node scripts/loadtest.ts http://localhost:3000 50 150   # against a running server
```

## Stack substitutions
The build environment had no package registry access, so some recommended libraries were replaced:

| Brief | Used | Note |
|---|---|---|
| Vite | esbuild (`scripts/build.ts`) | no hot reload dev server |
| Tailwind, headless UI | plain CSS tokens, native `<dialog>` | |
| TanStack Query | `useLive` hook | state is push-driven |
| Lucide React | react-icons `lu` set | same icons |
| Prisma | SQL migrations + `server/db/pg.ts` | **hand-written wire client; consider `pg` for long-term use** |
| redis client | `server/db/redis.ts` | hand-written, small |
| jsonwebtoken, bcrypt, web-push | `node:crypto` | HS256, Argon2id, RFC 8291/8292 |
| Vitest, Supertest | `node:test`, `fetch` | |

Use `npm ci` with the included lockfile.

## Documents
[Architecture](ARCHITECTURE.md) · [API](API.md) · [Database](DATABASE.md) · [Security](SECURITY.md) · [Deployment](DEPLOYMENT.md) ·
[Tests](TEST_REPORT.md) · [Performance](PERFORMANCE_REPORT.md) · [Requirement audit](REQUIREMENT_AUDIT.md) · [Interview guide](INTERVIEW_GUIDE.md)
