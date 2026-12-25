# Database
Schema: `server/db/migrations/001_init.sql`. Applied once each, in order, at boot or by `npm run migrate`, under an advisory lock.

| Table | Key constraints |
|---|---|
| users | unique lower-case email; role in (fan, admin) |
| matches | engine state JSON, `current_cycle`, `last_seq` |
| game_cycles | PK (match, cycle); final result |
| innings | unique (match, cycle, number) |
| balls | **unique (match_id, seq)**; FK to innings; full event as JSON plus commentary |
| predictions | **unique (user, match, cycle, innings, over)**; partial index on pending |
| prediction_results | PK = prediction id, so a pick is scored once |
| chat_messages | length check; index (match, id) |
| moderation_events | category and layer only, not the rejected text |
| match_summaries | exactly three highlights (check) |
| commentary_jobs | unique (kind, key); partial claim index |
| push_subscriptions | PK endpoint |

Balls grow without limit: about 35,000 a day at 2.5 s. Plan partitioning or archiving of old cycles for long-running deployments.
