---
name: PostgreSQL race-test isolation
description: Non-obvious PostgreSQL constraints when testing concurrency without operational writes.
---

## Current authorization boundary for batch-to-reservation linking

Use only an already prepared, verified isolated test database with the required
schema. Do not create or modify tables, provision or start a database instance,
or use the application database for test writes.

**Why:** The user explicitly imposed this boundary on 2026-10-21 after declining
disposable fixture-table creation. The techniques below are not permission to
create schemas or tables for linking verification.

**How to apply:** The user subsequently authorized implementation and safe
checks without a prepared test database. Continue code work, typecheck, build
and connection-free tests; report database/browser verification gaps explicitly.
Do not substitute temporary tables or isolated schemas within the application
database, and do not treat an unavailable test target as a code-work blocker.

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

When using an actual disposable database, change the database path in the
connection URL and assert `current_database()` before any schema writes.
Passing a separate `database` option alongside `connectionString` is not enough:
node-postgres lets the URL override that option.

**Why:** A disposable-database test initially connected to the original database
despite an explicit database option; its first CREATE failed without modifying
existing tables. The connection assertion prevents a dangerous silent fallback.
