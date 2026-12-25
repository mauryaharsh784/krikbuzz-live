# Interview guide

## 1. How does a disconnected fan recover missed balls?
The browser remembers the last sequence it applied. It reconnects with exponential backoff and jitter to `/ws?since=N`. The server reads `seq > N` from PostgreSQL in pages of 200 and then continues live. Nothing depends on server memory, so any instance can serve the reconnect.

## 2. How do replay and live avoid racing?
One cursor per client. Only `cursor + 1` is ever sent directly; anything else raises a target and a single catch-up loop reads the database. The check that ends the loop and the flag reset run with no `await` between them, so a publish cannot slip through. The client also has a sequence gate as a second guard. See `Client` in `server/realtime/hub.ts` and the slow-store unit test that drops every third publish.

## 3. How is the AI kept from inventing numbers?
Numbers are computed in `domain/stats.ts`. Numeric questions are answered by templates, not by the model. The model can classify a paraphrase into a fixed list. Match summaries in Ask use verified templates so runs and wickets cannot be swapped by a rewrite. Commentary gets only one ball's facts and is checked for numbers, other players' names and embellishing vocabulary. Limit: a filter cannot prove a sentence true; it can swap which number belongs to what in a rewrite.

## 4. How do predictions stay locked under concurrency?
Submission and delivery both take the match row lock. A submission is therefore wholly before the ball (accepted) or after it (sees the over started, rejected). The unique constraint stops duplicates, and `prediction_results` keyed by prediction id stops double scoring. Cost: submissions for one match are serialised. At large scale, take `FOR SHARE` for submissions or queue them, and test writer starvation.

## 5. Why do legal balls matter?
An over is six legal deliveries. A wide or no-ball adds runs but must be bowled again. Overs, run rate, quotas and over settlement would all be wrong if illegal balls counted. 29 legal balls is "4.5", 30 is "5.0".

## 6. What breaks first at 100,000 fans? (not tested; reasoning only)
- **Fan-out CPU on the event loop** comes first: each ball is serialised and written per client. Serialise once per event (not yet done) and add instances.
- **Memory:** idle sockets cost tens of kB each including kernel buffers, so several GB in total; a slow client is cut at 1 MB buffered.
- **Bandwidth:** a ball is roughly 0.8 kB. 100k clients every 2.5 s is about 32 MB/s before commentary, chat and heartbeats. The one-second heartbeat alone is 100k messages a second: lengthen it. Send smaller events.
- **Reconnect storm:** after a deploy, 100k replays and snapshot loads hit PostgreSQL. Cache recent balls per instance keyed by sequence, serve snapshots from a CDN, drain instances gradually.
- **Reconciliation** queries once per room per second per instance: cheap now.
- **Chat fan-out** is messages × viewers, the worst amplification. Sample or batch it.
- **Leaderboard** recomputes over all predictions on each over: materialise totals.
- **Redis** single channel carries every match: shard by match. It is not durable, which the database reconciliation covers.
- **Database** write lock per match serialises predictions; add pooling (PgBouncer) and read replicas.
- **Load balancer** needs WebSocket support and long idle timeouts; sticky sessions are not needed.
- **Observability:** add delivery lag, replay rate, buffered bytes, job queue depth and event-loop delay metrics. Only admin counters exist today.
- **Failure recovery:** simulator failover via advisory lock; lost publishes repaired from the database. PostgreSQL itself is the single point of failure.
