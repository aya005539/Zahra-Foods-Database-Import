# Zahra Foods — Database Import

Current authorized scope includes Orders Management, the Production foundation, shared identity, access administration, production-line permissions, and read-only historical Batch List and Batch Details with search/filters. Replit Auth is the temporary MVP provider; each staff member needs a Replit account. Identity/access records and explicitly entered operational orders may be created through these workflows, but do not seed, backfill, repair or modify historical factory records. No batch capture, approval or correction workflows are built yet. See `docs/orders-management.md` for order policy and tests, `docs/production-access.md` for access setup, `docs/production-batches.md` for read-only history and tests, and `docs/production-data-policy-plan.md` for remaining operational decisions.

## Run & Operate

- Start managed workflow `artifacts/production: web` for the product preview at `/` (Production route `/production`).
- Start managed workflow `artifacts/api-server: API Server` for the existing API at `/api`; managed workflows supply ports and base paths.
- Start managed workflow `artifacts/mockup-sandbox: Component Preview Server` for the unchanged canvas at `/__mockup`.
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- Do not run Drizzle schema push: its schema covers authentication only, not the factory tables. Use the additive `node lib/db/setup-production-access.mjs` for identity/access setup; original tables are defined in `lib/db/zahra-schema.sql` and the approved additions in `lib/db/zahra-additional-tables.sql`.
- The original importer `lib/db/import-zahra.mjs` assumes exactly seven public tables. Do not rerun it against the expanded database; it will safely reject the additional tables. The additive SQL has already been applied and intentionally fails on repeat execution.
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/production/README.md` — application architecture, startup, and manual checks.
- `artifacts/production/src/lib/api/README.md` — contract-first integration boundary.
- `lib/api-spec/openapi.yaml` — API contract source of truth.

## Architecture decisions

- Preserve workbook anomalies, missing ingredient references, original statuses, and historical over-capacity schedules; do not silently repair them.
- Excel timestamps have no timezone. Preserve wall-clock values without assigning one, rounding floating-point serial noise to the intended second. Keep the original workbook unchanged.
- The import is transactional. Re-running it compares all fields and never overwrites records.

## Product

Production & Batch Management provides shared sign-in, line-scoped Production access, administrator-managed grants, read-only batch history, integrated Unified Search and operational Orders. Production, Orders and Traceability share the main navigation. Orders requires active staff but no line assignment; sales, manager and admin can create/edit. Access is an admin-only account utility. See `docs/production-traceability.md` for exact-ID search, relationship scope and tests. Batch capture, approval and correction workflows remain unavailable.

## User preferences

For every task, include and follow this instruction: "Implement only this task. Test the changes, report what was created and any important decisions, explain exactly how I can test it, then stop and wait for my next task."

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
