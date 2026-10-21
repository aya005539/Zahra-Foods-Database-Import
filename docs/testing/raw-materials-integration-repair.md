# Raw materials integration repair — 2026-10-21

## Environment and migration evidence

The database inspected and repaired was the **current task workspace development
database**, reached by the API's unmodified `@workspace/db` pool using the runtime
`DATABASE_URL`. No connection strings, sessions, or credentials are recorded here.

- Development preview:
  `https://6462bbaf-1fc2-499a-a349-85d61d7e3e66-00-2p6rw37zawzkv-ony91d7k.reed.replit.dev`
- Database: `heliumdb`; PostgreSQL system identifier: `7698326321253404692`.
- The development SQL tool and the API pool returned the same identity.
- Before migration all three `to_regclass` checks returned null; real
  authenticated materials and suppliers GET requests both returned 500.
- The unchanged approved `lib/db/raw-material-registers.sql` was applied only
  after the disposable regression suite passed.
- The migration transaction checked the database identity and refused any
  existing/partial register tables or named receipt indexes. It took SHARE
  locks and compared deterministic row hashes for `raw_ingredient_lots`,
  `batch_records`, `batch_ingredient_lots`, `finished_lots`, and
  `finished_lot_batches` before commit: all unchanged.
- The resulting three tables contain zero rows. Both approved receipt indexes
  and all three primary keys exist; the added tables have zero triggers.
- No historical updates, backfills, permission grants, production migrations,
  deployment changes or startup DDL were made. A development-only post-merge
  migration was subsequently authorized explicitly (see below).

**Environment boundary:** this evidence is for the task preview identified above,
not for a separately running main preview. A code merge does not copy this
database state. The newly approved guarded post-merge step applies the same SQL
in main development if its schema is wholly absent, or verifies it if present.
It logs the actual database identity. Do not
interpret this report as verification of a different database.

## Actual backend checks

```sh
pnpm --filter @workspace/api-server exec tsx --test ../../lib/db/raw-materials.test.mjs
pnpm --filter @workspace/api-server exec tsx ../../docs/testing/raw-materials-live.mjs --expect-missing
# Apply approved SQL to the confirmed development target, then:
pnpm --filter @workspace/api-server exec tsx ../../docs/testing/raw-materials-live.mjs
pnpm run typecheck
```

- Disposable PostgreSQL suite: **2 passed, 0 failed**. Exercises actual schema,
  historical preservation, registrations, receipts, audit rollback, duplicate
  and race behavior, access checks, filters, pagination, and HTTP handlers.
  All write-flow fixtures are isolated in a newly created and dropped database.
- Live development HTTP: **200** for materials (15 recorded-name groups) and
  suppliers (6 recorded-name groups). No-match searches returned exactly
  `{items: [], page: 1, hasMore: false}` for both.
- Live checks use a temporary session for an existing active administrator;
  the script removes the session in `finally`. They do not mock endpoints,
  create grants, or insert catalog/receipt evidence. This tests the application's
  session authentication path, not an external provider's login availability.
- Workspace typecheck: **passed**.
- API and frontend workflows restarted successfully. Logs show the expected
  pre-migration 500 responses and post-migration 200 responses.

## Layout regression coverage

The receipt form now uses a container-width threshold (38rem) rather than a
viewport breakpoint. The narrow sidebar uses one column; a sufficiently wide
detail form uses two. Fieldsets can shrink, selection content and UUIDs wrap,
and pagination and success messages can wrap without escaping the card.

`raw-materials.playwright.mjs` retains the original browser-local fixture flow
and invokes `raw-materials-layout.mjs` for desktop (1280px) and phone (390px),
sidebar and wider detail placements, loading, empty, failed catalog requests,
and long selected names with validation errors. Geometry assertions check
fieldset overlap, child overflow, page overflow, and expected column counts.

These fixture checks explicitly mock catalog responses. They cannot establish
live database integration.

### Executed browser results

- Separate unmocked authenticated browser: materials and suppliers no-match
  searches displayed their proper empty states; both registered-only receipt
  pickers displayed empty states. Desktop and 390px mobile screenshots captured.
  No receipt was submitted. Temporary session removed; no OIDC override used.
- The initial mocked browser matrix exposed a long-name catalog-column overflow
  at 1280px. The grid's minimum track width and entry-name wrapping were fixed.
- After that fix, the complete committed fixture script passed, including all
  **16 layout combinations**, validation errors, original registration/receipt
  payload checks, conflict retention, and access-state behavior. Anonymous real
  API GET still returned 401. The frontend typecheck passed after the fix.

Exact successful command (temporary host package symlink removed afterward):

```sh
ln -s /mnt/pid2/node_modules/playwright node_modules/playwright
trap 'rm -f node_modules/playwright' EXIT
BASE_URL="https://${REPLIT_DEV_DOMAIN}" \
CHROMIUM_PATH=/nix/store/71577rskzyhch3axhdqx7faygc2xyn4v-playwright-browsers-1.55.0-with-cjk/chromium-1187/chrome-linux/chrome \
  node docs/testing/raw-materials.playwright.mjs
```

`CHROMIUM_PATH` is optional when Playwright has its compatible browser installed.
No project dependencies were added. The earlier tester could not resolve the
package via a plain Node invocation; that was a harness issue, resolved by the
temporary symlink above, not evidence of an app failure.

## Repeating on main development

### Approved post-merge path

The user explicitly approved a guarded development-only post-merge migration
on 2026-10-21. `scripts/post-merge.sh` now runs
`node lib/db/setup-raw-materials.mjs`, then the existing setup steps, then
the live authenticated HTTP checker. The checker logs the preview address and
database identity, verifies both catalog and no-match responses, and removes its
temporary session. A failed HTTP check fails setup rather than claiming success.
The API must be running during this check; if unavailable, start its managed
workflow and rerun post-merge setup. Workflow reconciliation subsequently restarts
running services.

The migration guard rejects deployments, `NODE_ENV=production`, and missing
development domains before connecting. It uses an advisory transaction lock,
rejects partial relations, and compares columns/defaults, constraints, indexes,
triggers and RLS settings with temporary reference tables built from the exact
approved SQL. It never repairs mismatched existing schema automatically.
No production build or startup command calls this script.

Additional verification:

```sh
node --test lib/db/setup-raw-materials.test.mjs
node lib/db/setup-raw-materials.mjs
```

Both migration tests passed, covering environment guards, absent schema,
idempotent repeats with populated registers, unexpected columns, missing indexes,
and preservation on failure. The task database returned “verified existing.”
The original disposable write-flow suite was rerun: 2 passed, 0 failed.
The complete post-merge setup and workflow reconciliation were also executed
successfully in the task workspace: schema verified existing; both live
authenticated catalog and filtered-empty checks passed. This tests the actual
merge setup command, not only the isolated migration helper.
Main's post-merge output remains the authority for its actual migration/HTTP
results; this pre-merge report does not claim those have already occurred.

The user confirmed main's development preview as
`https://6462bbaf-1fc2-499a-a349-85d61d7e3e66-00-2p6rw37zawzkv.reed.replit.dev/`.
Read-only HTTP checks there returned 401 for both catalog endpoints when sent
a newly created task-workspace session (removed afterward). This means the task
session cannot authenticate main; it does **not** establish main's table state.
The available database connection still identifies the task workspace, so no
main database migration or authenticated-main success is claimed.

1. Confirm main's API database identity without printing its connection string.
2. Inspect all three table names and both receipt index names. Stop on partial
   or incompatible schema; do not improvise a schema or run partial ORM push.
3. If all are absent, run the disposable suite, then use the approved guarded
   setup step in that confirmed development database, preserving existing rows.
4. Run the live HTTP checker in that workspace and browse the protected pages.
5. Run browser fixtures separately and label them as simulated UI tests.
6. Record main's preview/database identity and real response results. Do not
   replace this step with a prior task workspace's successful check.
