# Member 3 — Raw Materials & Suppliers

## Scope and ownership

This is a separate section of the existing Production app:

- `/raw-materials` — materials, search and receipt-specific filters.
- `/raw-materials/suppliers` — supplier directory and independent registration.
- `/raw-materials/detail?key=...` — exact selected registered entity or recorded-name
  group, explicit supplier associations, paginated receipts and downstream evidence.
- API namespace: `/api/raw-materials/`.

Member 3 is code ownership, not an account role. No roles or grants were added.
Read access requires an active administrator or an active user with assigned
Production lines. Only active administrators can create materials, suppliers,
or receipts. Current access is checked at the HTTP boundary and again inside
write transactions. Downstream SQL checks current line visibility independently;
the client also separates evidence caches by access context.

Member 1 Traceability UI, components, query implementation, routes, recall
functionality and tests were not changed or reused. Navigation and route
registrations are additive. Existing generated API operations remain unchanged;
new operations are added from `lib/api-spec/raw-materials.yaml`.

## Persistence and migration impact

The user approved `docs/raw-materials-schema-approval.md` on 2026-10-21.
The exact three-table migration in `lib/db/raw-material-registers.sql` was tested
in a disposable PostgreSQL database, then applied to development only.
**This is not evidence that every development environment has the tables.**
Code merges do not transfer database state. The user has now approved guarded
development-only application through this project's post-merge setup. Partial
Drizzle push remains unsafe for the existing factory schema.
See `testing/raw-materials-integration-repair.md` for the exact
development database repaired and live-versus-mocked verification evidence.
Do not run it again on the same database: it intentionally fails if its tables
already exist. Use `node lib/db/setup-raw-materials.mjs` in confirmed development:
it verifies compatible existing tables rather than reapplying the raw SQL, and
stops on partial/incompatible schema. It is wired only into development
post-merge setup, not imports, application startup, or deployment. Never run
partial ORM push.

No production migration or deployment occurred.

### Browsing and reusing existing names

Catalog pages now use read-only exact-name display groups. Historical evidence
and every registered identity appear as separate sections inside one name card.
Grouping happens before pagination. It does not create a link between a register
entry and old receipts; case/spacing variants and null/blank names remain distinct.
Existing pickers and suggestions retain their ungrouped APIs.

With receipt filters active, only identities with matching receipts appear.
Each row reports matching receipt count separately from that identity's total.
Material detail links still use the original exact key. Supplier detail dialogs
show only receipts belonging to the selected key, with independent pagination.
An administrator may start a new receipt from a registered supplier, but must
select a material explicitly. No combined historical/registered receipt count
is used to imply an unrecorded relationship.

Receipt pickers use `registeredOnly=true`, applied before server pagination.
Search suggestions on the main catalogs also browse historical recorded names
without converting them into receipt identities. New material/supplier dialogs
within a receipt select the created ID and preserve the unsaved receipt fields.
Exact-name registration duplicates return a conflict directing the user to choose
an existing entry; existing ambiguous duplicates are not merged.

Admins in development can open **Import existing names → Review names**, review
the exact historical labels, tick confirmation and apply. This appends register
entries only, never updates old lots or creates historical sidecars. Blank/invalid
names and ambiguous existing matches are reported for review. The operation is
audited, serialized with normal registrations, and safe to repeat.
It is deliberately not enabled on a deployment. No automatic import runs at
startup or during setup. See `testing/raw-material-name-import.md` for verification
and the distinction between disposable tests and real data population.

- Registers begin empty; registering creates no raw lot.
- Each successful receipt transaction appends exactly one row to
  `raw_ingredient_lots` using the original five columns and types, plus one
  sidecar association and one existing audit-log entry.
- Register names are copied exactly as receipt-time name snapshots. IDs are
  explicit selections, not name matching. Date-only values may be null.
- All receipt writes roll back together on failure. Duplicate lot IDs return
  an actionable 409 conflict without overwriting the existing row.
- All historical strings, nulls, rows and relationships stay unchanged.
- No foreign keys, triggers, constraints, columns, or indexes were added to
  existing tables. Logical references are checked transactionally by the
  application; direct SQL writers can bypass this protection.
- No edit, merge, deletion, backfill, approval, inventory, purchasing, shipment
  or quantity-recording workflow was added.

Recorded-name groups preserve exact strings (case, whitespace, empty string and
null are distinct). Equal names do not associate historical lots with a register.
Supplier associations on material detail mean explicit new-receipt selections;
historical receipt supplier strings are separately visible on each receipt.

Material filters use literal case-insensitive substrings, not wildcard matching.
Expiry bounds are inclusive calendar dates. Unknown expiry excludes date bounds.
Lot-specific filters must match a single receipt; materials without receipts
remain visible when no lot-specific filter is active. Pages contain 20 records
with deterministic tie-breaking. Downstream edges are deduplicated using the
legacy batch lot ID and junction table. Finished/customer evidence derives only
from accessible batches, and missing evidence is never a claim of no impact,
verified delivery, or exhaustive recall coverage.

## Preview verification

Use the existing **Production & Batch Management** preview. Start/restart:

- `artifacts/api-server: API Server`
- `artifacts/production: web`

With an already authorized administrator account:

1. Open **Raw Materials**, register a uniquely named material with notes.
   Confirm it appears with zero receipts. Open its details; no dummy receipt
   or supplier association should exist.
2. Open **Suppliers**, register a uniquely named supplier. Return to materials.
3. Use **Record receipt**; search and explicitly select those registered entries.
   Enter a unique lot ID and optional received/expiry calendar dates. Save.
4. Open material detail and reload: verify exactly one receipt, the selected
   supplier association and the unchanged recorded names/dates.
5. Submit the same lot ID again: verify the conflict message, retained input and
   no overwritten receipt. Use a different ID only if another real receipt is
   intended; there is deliberately no deletion UI.
6. Check name/supplier filters and an expiry range with equal endpoints.
   Select unknown expiry to replace the range. Clear lot filters to see
   independently registered materials with no receipts.
7. Browse a recorded-name group and compare an equal-name registered entry:
   they are separate identities, never automatically linked.
8. Expand **Downstream** on a historical receipt. Verify recorded batch,
   finished-lot, product and customer fields and the evidence notice.
9. With an already authorized non-admin assigned to a line, verify browsing is
   available, creation controls are absent, and restricted batch/customer
   evidence is excluded. Inactive/unassigned users must be denied.

These steps create permanent append-only development evidence when run against
the real preview. Prefer the disposable backend test and browser-local fixture
test below for repeatable checks without polluting app records. Do not create
account grants just to test this feature.

## Commands and results

Run from the workspace root:

```sh
pnpm --filter @workspace/api-spec run codegen
pnpm run typecheck
pnpm --filter @workspace/api-server exec tsx --test ../../lib/db/raw-materials.test.mjs
pnpm --filter @workspace/db exec node --test fresh-import.test.mjs
pnpm --filter @workspace/api-server exec tsx --test \
  src/lib/traceability.test.ts src/routes/traceability.test.ts \
  src/lib/finished-lots.test.ts src/lib/batch-registration.test.ts \
  ../production/src/features/traceability/graph-model.test.ts \
  ../production/src/features/traceability/recall-model.test.ts \
  ../production/src/features/traceability/search-model.test.ts
```

Verified:

- Code generation and workspace typecheck passed.
- New backend suite: 2 tests passed, including disposable database creation,
  schema/trigger and historical-row/edge preservation, independent registration,
  receipt inserts, atomic rollback, duplicates, two-session ID races, null/blank
  groups, literal search, inclusive date filters, catalog/receipt pagination,
  strict inputs, authorization/revocation, line evidence, HTTP status/CSRF checks.
  The test asserts its database name before any schema writes and drops it in
  cleanup. Requires a database user allowed to create disposable databases.
- Fresh original import regression: 1 passed.
- Unchanged combined Traceability/model/batch-registration/finished-lot group:
  **24 passed, 1 failed**. The failure is the same pre-implementation
  `src/lib/finished-lots.test.ts` fixture error: `column b.shift does not exist`.
  This is not a clean pass; the existing fixture-alignment task covers it.
- Both workflows restarted and served normally; no startup errors.
- Anonymous screenshot confirms the sign-in boundary only, not protected pages.

Browser coverage and limitations are recorded in
`docs/testing/raw-materials-report.md`. Browser fixtures verify client behavior;
the disposable PostgreSQL/HTTP suite verifies actual persistence and permissions.
No claim is made that an operational authenticated receipt was created.

The new browser test passed, including exact form payloads, navigation/reload,
receipt conflict retention, evidence display, denied/non-admin states and a
390px layout. The three unchanged legacy browser scripts did **not** pass:
Traceability search waits for `trace-match-raw_lot-RAW-77`, ingredient tracing
waits for `tab-ingredient-tracing`, and recall waits for `[aria-current="step"]`.
Those selectors were not reached. Their tests and feature code remain unchanged;
do not interpret these incomplete browser regressions as passing checks.
The report includes exact executed commands and the temporary Playwright
harness needed in this environment; no project dependency was added.
