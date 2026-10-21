---
name: PostgreSQL race-test isolation
description: Non-obvious PostgreSQL constraints when testing concurrency without operational writes.
---

Cross-session tests requiring real commits cannot use session-local temporary
tables as shared fixtures. Use disposable isolated schemas with no public
search-path fallback; check copied defaults for shared sequences and ensure
fixture foreign keys cannot reference operational tables. Always clean up.

**Why:** A single connection with savepoints proves rollback behavior, not
competing committed transactions; using production-shaped fixtures must not
advance public sequences or mutate operational records.

**How to apply:** Keep HTTP boundary tests isolated with temporary tables, and
use independent sessions for actual mutation race tests. Within a transaction,
PostgreSQL can cache activity snapshots: refresh the statistics snapshot when
observing newly connected participants or the lock barrier may falsely time out.
