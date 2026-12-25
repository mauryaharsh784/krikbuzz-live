# Test report
Run 25 December 2026 on Windows 11: Node 24.19.0, PostgreSQL 16 (disposable cluster), Redis 7, Chrome through Playwright.

| Check | Result |
|---|---|
| `npm ci`, `npm audit` | pass, no known vulnerabilities |
| `npm run typecheck` (strict) | pass. JSX attributes, express and ws use minimal local declarations, so those are checked loosely |
| `npm run build` | pass |
| `npm run test:unit` | 29 of 29 |
| `npm run test:integration` | 23 of 23 |
| `npm run test:e2e` | 33 of 33, 320 to 1920 px in both themes |
| axe-core, WCAG 2.2 A and AA rules, 390 and 1440 px, both themes, every view | 0 violations |
| Load, 50 clients for 120 s, 10 dropped and resumed | see [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md) |
| PostgreSQL over TLS 1.3 | `sslmode=require`, `verify-full` and `no-verify` connect; an untrusted certificate is refused |
| Docker image | builds; its filesystem ran as a non-root user on a custom `PORT`, served the site and live feed, and stopped cleanly |
| Lint, Compose, CI workflow | **not run** |

## AI
Automated tests use a local stub for provider replies. The full flow was also run by hand against a real model, Llama 3.2 on Ollama, through the OpenAI-compatible adapter:
- 27 of 27 deliveries received commentary that passed the fact checks;
- the three innings highlights were reworded and passed;
- English and Hinglish banter was accepted (201) and a Hinglish hate message was refused (422);
- a Hinglish question was answered from the database, and an unrelated request was declined.

**Gemini, Groq and OpenRouter themselves have not been called**: no key was available. The Gemini request and reply format is tested against the stub only.

## Not covered
Hosted deployment, real push delivery to a device, real microphone input, installing the PWA on a phone, on-screen keyboards on real phones (simulated by shrinking the viewport), screen readers, Safari and Firefox.
