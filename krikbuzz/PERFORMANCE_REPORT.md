# Performance report
## Current build, 25 December 2026
50 clients for 120 s against `NODE_ENV=production`, PostgreSQL over TLS and Redis, all on one Windows laptop. Raw output: [docs/release-load.json](docs/release-load.json).

| Measure | Result |
|---|---|
| Clients connected; dropped and resumed | 50; 10 |
| Deliveries expected / received | 2,400 / 2,400 |
| Missing / duplicate / out of order | 0 / 0 / 0 |
| Received by replay | 40 |
| Live latency p50 / p95 / max | 8 / 34 / 44 ms |

## Earlier build

Measured 23 December 2026 with `scripts/loadtest.ts`.

| Measure | Run A | Run B |
|---|---|---|
| Ball interval | 2500 ms | 500 ms |
| Duration | 150 s | 90 s |
| Clients connected | 50 | 500 |
| Clients dropped and resumed | 10 | 100 |
| Deliveries generated | 61 | 180 |
| Expected (deliveries × clients) | 3,050 | 90,000 |
| Received | 3,050 | 90,000 |
| Missing | 0 | 0 |
| Duplicates | 0 | 0 |
| Out of order | 0 | 0 |
| Received by replay | 40 | 2,000 |
| Live latency p50 | 5 ms | 8 ms |
| Live latency p95 | 10 ms | 16 ms |
| Live latency max | 54 ms | 27 ms |

Latency is from the server timestamp (taken just before commit) to client receipt; replayed balls are excluded.
Server resident memory at the end of run B: about 137 MB.

## What this does not show
- Server, database and load generator shared one 2-core container over loopback: no network latency, TLS or packet loss.
- One instance; the two-instance Redis path was tested functionally, not under load.
- HTTP endpoints, chat fan-out, predictions under load and LLM latency were not load-tested.
- Nothing near 100,000 connections was attempted.
