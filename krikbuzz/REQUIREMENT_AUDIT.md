# Requirement audit
Status reflects what was actually run (TEST_REPORT.md). "Stub" means verified against a local stand-in for the LLM.

| Requirement | Status | Evidence or remaining work |
|---|---|---|
| Exact API and WebSocket contract | VERIFIED | integration tests |
| Signup, login, Argon2id, JWT, roles, 401/403, rate limits | VERIFIED | integration |
| Cricket engine rules | VERIFIED | unit; simplifications in ARCHITECTURE.md |
| Persist before broadcast, transactional | VERIFIED | code and integration |
| Endless demo across cycles, seq never resets | VERIFIED over short runs | 2 and 20 over matches; no multi-day soak |
| One simulator across instances | VERIFIED | two-instance test |
| Replay, ordering, race safety, heartbeat | VERIFIED | unit, integration, browser |
| Ping timeout and backoff | IMPLEMENTED BUT NOT VERIFIED (ping), backoff bounds unit-tested | |
| Slow-client handling | VERIFIED with a fake socket | |
| 50 clients under 1 s | VERIFIED on loopback | repeat on deployed host |
| Predictions, locking, scoring, void policy, concurrency, leaderboard | VERIFIED | integration |
| Chat persistence, broadcast, 429, 422 | VERIFIED | integration, browser |
| AI moderation with a real LLM | VERIFIED with a local Llama model, English and Hinglish; hosted providers NOT VERIFIED | needs an API key |
| Commentary for every ball | VERIFIED with a local Llama model (27 of 27); queue, retry, quota pause, non-blocking VERIFIED (stub) | hosted quota may limit coverage |
| Ask: grounded numbers, refusal, injection | VERIFIED for tested phrasings | keyword classifier misses some wording without an LLM |
| Ask: LLM formulates the response | PARTIAL by design: templates for numeric answers | |
| Request timeouts, bounded retry, question cache | VERIFIED (unit), except the cache | |
| Gemini, Groq, OpenRouter adapters | formats VERIFIED against a stub; real services NOT VERIFIED | one call per provider |
| Responsive UI at 8 widths, both themes, no overflow | VERIFIED in Chrome | |
| Desktop and mobile navigation, loading and error states | VERIFIED | browser |
| WCAG 2.2 AA | PARTIAL | axe-core reports 0 violations; no screen reader test |
| Admin dashboard | VERIFIED (access, simulate); panels visually checked | |
| Schema, constraints, seed | VERIFIED | |
| G1 Redis Pub/Sub and outage recovery | VERIFIED | two instances in one test process |
| G2 three-highlight summary | VERIFIED computed, and AI-worded with a local Llama model | |
| PWA offline scorecard | VERIFIED | |
| PWA installable | VERIFIED by Chrome's installability check | install on a device not done |
| Wicket push | IMPLEMENTED BUT NOT VERIFIED | encryption, send path, subscribe tested; real browser delivery not |
| Voice Ask | IMPLEMENTED BUT NOT VERIFIED | tested with a fake recogniser only |
| TypeScript strict | VERIFIED, with local type shims | |
| Lint | BLOCKED | add eslint with typescript-eslint |
| Vite, Tailwind, TanStack Query, Prisma, Vitest, Supertest | NOT IMPLEMENTED | substitutions in README.md (recommended stack) |
| Docker | VERIFIED: image builds and its filesystem runs | Compose not run |
| CI checks | IMPLEMENTED BUT NOT VERIFIED | push to GitHub |
| Deployment | NOT DONE | `render.yaml` and steps ready; needs accounts |
| Documentation | written | |
