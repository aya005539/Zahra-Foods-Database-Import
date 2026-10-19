# Zahra Foods — Database Import

Current authorized scope is the seven original Excel tables plus seven approved empty operational tables. Do not enter, copy, seed, or backfill data into the new tables, or build screens, APIs, or application features without a new request.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- Do not run Drizzle schema push while its schema is empty: the original tables are defined in `lib/db/zahra-schema.sql` and the approved additions in `lib/db/zahra-additional-tables.sql`.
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

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

- Preserve workbook anomalies, missing ingredient references, original statuses, and historical over-capacity schedules; do not silently repair them.
- Excel timestamps have no timezone. Preserve wall-clock values without assigning one, rounding floating-point serial noise to the intended second. Keep the original workbook unchanged.
- The import is transactional. Re-running it compares all fields and never overwrites records.

## Product

_Describe the high-level user-facing capabilities of this app once they exist._

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
