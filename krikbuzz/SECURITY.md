# Security
This is a self-review by the author of the code, not an independent audit or penetration test.

## Controls
- Argon2id (19 MiB, 2 passes); dummy verification for unknown emails; login limits per account and per IP.
- HS256 tokens with fixed algorithm, expiry and constant-time check; role re-read from the database per request.
- Signup ignores any role field. Admin comes only from environment variables.
- All values are bound parameters in the PostgreSQL extended protocol.
- Zod validation, 10 kB body limit, 1 kB WebSocket payload limit.
- CSP, nosniff, frame denial, HSTS in production, CORS allow-list.
- Chat renders as React text nodes.
- Production refuses to start with `MODERATION_FAIL_MODE=rules`, the example `JWT_SECRET`, or half-configured LLM, VAPID or admin settings.
- LLM: keys server-side; output never executed; question never reaches SQL; the classifier can only return a fixed intent.
- Push endpoints restricted to known push services (limits SSRF).

## Tested
401/403, role escalation, forged token, `alg:none` (verification function), duplicate account, login limit, CORS, SQL text in inputs, oversized body, HTML in chat, admin status leaking secrets.

## Findings and residual risk
| Severity | Item |
|---|---|
| Medium | Token is stored in localStorage: an XSS bug would expose it. CSP reduces the risk. |
| Medium | No token revocation; a stolen token works until expiry. |
| Medium | Hand-written PostgreSQL and Redis clients have far less field use than the standard libraries. |
| Medium | Set `TRUST_PROXY=1` behind a proxy, or all users share one rate-limit bucket. |
| Low | Signup returns 409 for an existing email, which reveals that it is registered. |
| Low | WebSocket has no Origin check or per-IP cap. The feed is public and read-only. |
| Low | Without Redis, rate limits are per process. If Redis fails they fall back to per process. |
| Low | Leaderboard exposes internal user UUIDs. |
| Low | Grounding filters are word-level and cannot catch every false sentence. |
| Low | `npm audit` reported no known vulnerabilities on 25 December 2026. Re-run it before release. |

Committed test and CI files contain throwaway local passwords only. No real secrets are included.
