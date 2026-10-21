# Orders Management

## Current reservation workflow

The earlier safety-gate investigation below is historical. The user subsequently
confirmed that committed quantities include reservations, active admins may
approve/create, approval creates reservations and commits once, and cancellation
is limited to unstarted/unlinked reservations. Completion releases nothing.
See [Reservation approval](reservation-approval.md) for the implemented behavior,
verification, and remaining limitations.

Orders is part of the existing Production application at `/orders`, with the same
sign-in, shell and API. The order workflow reads `orders`, never `whatsapp_orders`;
the capacity tab separately reads existing production lines and schedules.
No migrations, imports, backfills, seeds or order-to-line associations are used.

## Production Reservations safety gate

Orders now also includes a Production Reservations tab; no new navigation
destination was added. Existing order entry/edit and Capacity Management remain.
Application orders with a product, positive plain-decimal quantity, and status
`new`, `reserved`, or `in_production` expose **Suggest Production Plan**.
This is only a structural entry point: final eligibility is unverified. It opens
an explanation, not an allocation or an unscheduled-total calculation.

- `GET /api/reservations?page=1` reads existing reservation/order/schedule/line
  relationships. Pages contain 25 rows, ordered by reservation UUID with count
  and rows from one statement. Reserved kilograms remain exact decimal strings;
  dates remain date-only. Each schedule ID remains distinct.
- Viewing reuses capacity visibility, not newly invented reservation roles.
  Active admins see all records; other active staff need assigned lines and
  see only those lines. Access reloads on each request. Missing schedules are
  visible only to admins; missing orders are labelled unavailable, not linked.
  Missing names/dates are not invented. Database failures return errors, not
  empty success. Client polling/focus refresh and denied-state handling hide
  previously loaded data on failure.
- `GET /api/reservations/planning-status` reports `available: false`.
- `POST /api/reservations` and
  `POST /api/reservations/{reservationId}/cancel` always reject accessible,
  same-origin JSON requests with HTTP 409 and stable code
  `RESERVATION_ACCOUNTING_UNVERIFIED`. Normal 401/403 failures remain; cancellation
  returns 404 for missing/out-of-scope records and 400 for malformed IDs.
  Request bodies cannot override the gate and are deliberately not interpreted
  as a future writable contract. There is no enabled approval endpoint.
- These routes perform SELECTs only: no reservation, commitment, order status,
  batch, consumption, traceability, or audit writes. No migrations or changes to
  `whatsapp_orders` were made.

### Decisions required before planning can be enabled

Verify whether stored committed quantities already include reservations, which
statuses consume/release capacity, cancellation after production/batch links,
reservation creator/reviewer/approver roles, and authorization/lifecycle rules.
Product-to-line eligibility, deadlines, planning horizon/calendar, balancing
policy and plan grouping are also not established. Do not infer these from
empty reservation tables. Balanced allocation, confirmation, approval and
cancellation are deferred, including their concurrency/idempotency testing.

Read-only development reinspection on 2026-10-20 found 26 schedules, 2 over
capacity and 0 reservations. These are development snapshots, not production
guarantees. No production database inspection was performed for this work.

Verification: `pnpm --filter @workspace/api-spec run codegen` and
`pnpm run typecheck` passed. The command
`pnpm --filter @workspace/api-server exec tsx --test src/routes/reservations.test.ts src/routes/capacity.test.ts src/lib/orders.test.ts src/lib/production-access.test.ts`
passed 10 tests. Reservation SQL tests use SELECT-only generated fixtures,
including exact quantities, paging, missing relations, all visible staff roles,
revoked scope/inactive access, errors and direct blocked requests. SQL guards
reject writes, and blocked requests leave fixture results unchanged. Existing
order regression tests use session-local temporary tables rolled back at end.

Browser verification passed with intercepted, isolated session/API responses:
desktop and 390px mobile tabs, keyboard-opened planning explanation, structural
order eligibility, disabled actions with no mutation requests, exact displayed
quantities, missing relationships, pagination, and 500/403 states hiding prior
rows. This was not real-login end-to-end testing. Capacity remained reachable,
but its unmocked requests returned 401 in that fixture session; actual capacity
data was verified by the API regression suite, not that browser run. Real
production authentication and reservation writes remain untested.

## Capacity Management

### Accounting investigation follow-up (2026-10-20)

The user requested an accounting fix only if the inclusion rule can be verified.
Reinspection did not establish that rule; no accounting implementation or schema
change was made. The safety gate remains closed, not a completed planning workflow.

Evidence:
- The importer copies workbook schedule values; it does not calculate commitments
  from orders. No original XLSX/CSV was found under attached_assets for comparison.
- The current capacity query reads stored committed_kg and computes
  capacity_kg - committed_kg using PostgreSQL numeric arithmetic.
- Live development schema shows an ordinary nullable numeric committed column,
  not a generated value. There are no public non-internal triggers or rules, nor
  public functions/procedures referencing committed_kg or production_reservations.
- Development has 26 schedules, zero reservations and zero reservation-batch links.
  Schedule 15 is 350 capacity / 420 committed; schedule 20 is 300 / 335.
  These over-capacity historical values were not changed.
- No automatic inclusion of reservation quantities exists in the inspected
  application. That does not prove imported commitments exclude the demand for
  orders that could later receive reservations, or rule out external/manual writers.

Required evidence before enabling:
1. The original schedule workbook or commitment ledger, with the source and
   as-of time of each committed quantity, and identification of any external or
   manual process maintaining it.
2. A per-schedule reconciliation: schedule ID, stored committed kg, included
   order/reference IDs and quantities, evidence reference, and unresolved kg.
   Do not require totals from reservation rows to match when those rows are empty.
   Unverified demand must not be reserved a second time.
3. An accountable planner's confirmation of whether commitments are an inclusive
   total or an exclusive baseline, which reservation statuses consume capacity,
   and what approval, production, completion and cancellation do to that load.
4. Confirmation of creator/approver/canceller roles and handling of partially
   produced reservations. Product/line eligibility and balancing rules remain
   prerequisites for a useful planning workflow.

Further record inspection found only one application order marked
not_applicable for reconciliation, no imported order reconciliation evidence in
orders, and no schedule/capacity/reservation audit entries under those entity
names. The attached proposed database decisions explicitly prohibit assuming
historical order inclusion and propose Orders/Capacity coordination with the
factory. That proposal does not identify or verify who maintains commitments.

Who must confirm (responsibilities to be designated, not inferred app roles):
- The project/business owner should identify the authoritative source and the
  actual person or process maintaining committed quantities.
- That source custodian should supply the original ledger/workbook, update
  procedure and as-of dates, including any external imports or manual adjustments.
- A factory planning representative authorized by the business owner should
  validate per-schedule included demand and lifecycle/release rules; the relevant
  order-record custodian should corroborate the order/reference links.
- The business owner must approve reservation permissions and cancellation policy.
No named person, app role, or team member is established as that authority by
the available evidence. Preserve the gate until these confirmations are supplied.

Safe alternatives, conditional on that evidence:
- Inclusive total: remaining = capacity - committed. Never subtract reservation
  totals again; future changes must maintain the inclusive total atomically.
- Verified exclusive baseline: remaining = capacity - baseline - consuming
  reservations. Do not increment that baseline for the same reservations.
  Introducing provenance storage would need a separately explained and approved
  schema change. Never relabel unexplained imported values as a verified baseline.
In either model, count each reservation once by schedule ID, not once per batch
allocation, and verify retries, concurrency and lifecycle transitions before writes.

Renewed verification:
- `pnpm run typecheck`: passed across the workspace.
- `pnpm --filter @workspace/api-server exec tsx --test src/routes/reservations.test.ts src/routes/capacity.test.ts src/lib/orders.test.ts src/lib/production-access.test.ts`:
  10 passed, 0 failed.
- Browser follow-up passed desktop and 390px mobile checks with intercepted
  auth/access/data responses: keyboard opening, eligibility, disabled actions,
  exact reservation quantities, missing links, and 500/403 hiding previously
  shown data. No reservation mutation requests occurred.
- Capacity GETs were mocked in this follow-up, resolving the earlier fixture
  gap: line selection worked and displayed 100.000 - 40.250 = 59.750 kg.
  This is UI verification, not a real authenticated backend integration test.
- Successful reservation creation/approval/cancellation were intentionally NOT
  tested because accounting verification did not pass. Real production data,
  real login, and future concurrency/idempotency behavior remain unverified.

Only documentation changed in this follow-up. No operational records, historical
values, whatsapp_orders, application logic, permissions or database schema changed.

### Capacity view behavior

The `/orders` destination defaults to Orders and includes a Capacity Management
tab. Switching tabs retains the order page and in-memory capacity filters.
Capacity is independent of permission to read Orders: staff without assigned
production lines can still use otherwise permitted Orders functionality.

- `GET /api/capacity/lines` returns accessible existing lines, even without schedules.
- `GET /api/capacity/schedules` accepts optional `lineId`, calendar `date`
  (`YYYY-MM-DD`), and `page` (1–1,000,000). Filters combine with AND.
- Active admins see all schedules, including records without a line. Other
  active provisioned users see only assigned lines; an explicitly unassigned
  line filter returns 403. Every request reloads existing access rules.
- Results are paged at 25, sorted by date descending (unknown last), line ID,
  then schedule ID. Counts and rows use one SQL snapshot. Duplicate line/date
  records remain separate and identifiable.
- Original numeric quantities are returned as text. PostgreSQL numeric
  subtraction/comparison computes remaining and over-capacity without floating
  point rounding. Unknown operands remain null; negative remaining is retained.
  Dates are date-only text, without browser/server timezone conversion.
- All capacity endpoints are GET-only SELECT queries. They never read order
  demand as committed capacity, write audit entries, create reservations,
  allocate batches, or modify schedules, lines, historical values or grants.

### Verification and environment limits

On 2026-10-20, read-only development inspection confirmed the repository schema:
nullable line/date/quantity fields and unrestricted numeric quantities. It had
26 schedules, fractional quantities, two over-capacity records, and no current
null or duplicate line/date records. Nulls, duplicate dates, empty lines, exact
high-precision decimals, zero, negative remaining, filters, pagination and
authorization are covered using SQL VALUES fixtures (no stored sample data).
Production inspection was attempted but unavailable: this agent session lacked
authenticated production-database access. Development observations are not
represented as production verification.

```sh
pnpm --filter @workspace/api-server exec tsx --test src/routes/capacity.test.ts src/lib/production-access.test.ts
pnpm --filter @workspace/api-server exec tsx --test src/lib/orders.test.ts
pnpm run typecheck
```

The existing Orders regression uses isolated transaction-local temporary tables
to exercise list/create/detail/edit and rollback, never stored sample orders.

A signed-in browser pass verified actual schedule #15 at 350 kg capacity,
420 kg committed and -70 kg remaining, line/date filtering, reset, pagination,
tab/filter retention, keyboard tabs, mobile horizontal scrolling, and logout.
Order detail/new/edit navigation was inspected without saving. Browser-only
responses verified empty/error/denied capacity states without blocking Orders.
Duplicate line/date preservation is verified by the isolated API fixture, not
the browser pass; duplicate primary-key IDs are not valid schedule data.

## Manual customer-order entry

Sales staff manually record customer orders received through WhatsApp or phone;
managers and admins retain the same entry permissions. This is not a message
integration: no automatic import, parsing or phone service is involved.

- The list, empty state and new/edit pages explain manual entry. Historical
  records keep their Imported label and remain read-only; the application does
  not infer a sales role from creator metadata.
- Channel stays a required free-text field. Keyboard-accessible WhatsApp and
  Phone suggestion buttons fill the field only when selected and return focus
  to it. Other text and saved channel spellings remain supported unchanged.
- Original message stays optional and multiline: paste a WhatsApp message or
  enter phone notes. Existing trimming and validation remain unchanged.
- Optional Taken by identifies whoever received the customer order, not
  necessarily the authenticated creator.
- Actual order received at is entered by the employee, with seconds; it is not
  prefilled with browser time. Logged at is a separate database-generated
  wall-clock value for application entries (historical records retain their
  original logged value). Created at is read-only system bookkeeping generated
  on initial save, not customer arrival time. Editing does not reset either
  logged or creation time. No timezone conventions have changed.

## Access and data rules

- All active, provisioned roles can read orders. Active sales, manager and admin
  roles can create and edit, even with zero line assignments.
- Every API request reads fresh application grants. Saves share the access
  administration transaction lock to prevent grant revocation racing a save.
  Mutations require the existing same-origin HTTPS JSON protection.
- New records use database-generated UUIDs, `application` origin, null legacy
  reference, `new` workflow status and `not_applicable` reconciliation status.
  Creator is the authenticated `app_users.user_id`, not free-text “Taken by”.
- Only customer, channel, product, quantity, received time, original message and
  taken-by can be edited. All other fields are server-owned. Historical/imported
  records are read-only. There are no delete or status-transition endpoints.
- Quantities are exact decimal strings from `0.001` through `999999999.999`.
  Exponents, extra decimal places, non-finite numbers and rounding are rejected.
- Received time is a real calendar value in `YYYY-MM-DDTHH:mm:ss` format.
  It is stored and returned unchanged as wall-clock text, without assigning a
  timezone. Logged time uses the database server's `localtimestamp`; it is **not**
  presented as a confirmed Palestine local time. Created/updated bookkeeping
  timestamps retain the existing timezone-aware database convention.
- Versions are checked under a row lock. A stale save returns 409; the form retains
  input and explicitly offers to reload the newer record.
- Each create/update writes its before/after audit entry in the same transaction.
  Failed audit writes roll back the order write. No reservations, allocations,
  schedules or historical tables are written.
- List pages contain 25 entries, ordered by creation time descending and UUID
  descending for ties. Empty pages still return the total from the same snapshot.

## API

`GET /api/orders?page=1`, `GET /api/orders/{uuid}`, `POST /api/orders`,
`PUT /api/orders/{uuid}`. POST accepts only the seven entry fields above; PUT
requires them plus the loaded `version` (optional message/taken-by may be null).
Required text is trimmed and must not be whitespace-only. Unknown/protected fields
return 400. Responses use 401 for signed-out requests, 403 for denied grants,
404 for missing records and 409 for stale versions. Failure messages are displayed
without claiming success or clearing the form.

The source contract is `lib/api-spec/openapi.yaml`; regenerate with
`pnpm --filter @workspace/api-spec run codegen`. Avoid YAML merge keys in this
toolchain: they are treated as literal properties, not expanded schema fields.

## Automated verification

```sh
pnpm --filter @workspace/api-server exec tsx --test src/lib/orders.test.ts
pnpm run typecheck
PORT=3000 BASE_PATH=/ pnpm run build
```

The order regression test uses session-local temporary copies of the existing
tables, runs the real router and PostgreSQL queries, and rolls everything back.
It does not seed public operational tables. Its identity header is confined to the
test-only Express harness, never the running application.

The build command supplies the non-secret port/base-path values required by the
existing Vite configs when run outside managed workflows. Plain `pnpm run build`
without these values stops at the unchanged canvas config.

Coverage includes required text, exact decimal/calendar boundaries, unknown fields,
read/create/edit, roles with no line assignments, inactive/unprovisioned/anonymous
denial, fresh grant revocation, origin checks, missing IDs, optimistic conflicts,
immutable bookkeeping, workflow preservation, imported-order edit denial,
pagination/empty results, audit writes and audit-failure rollback.
The isolated persistence test also covers WhatsApp multiline text, editing to
Phone notes, custom channel spelling, optional blank fields, and received time
independent of logged/created time, including save/read-back.

## Exact manual check

Use a development copy and intentionally entered test orders only. There is no
delete feature; do not create disposable orders in a live operating database.

1. Open `/orders` signed out: expect shared sign-in, not order data.
2. Sign in with an active sales/manager/admin account. Zero assigned lines is
   acceptable. Click **Orders**. If no orders exist, expect **No orders recorded yet**.
3. Click **New order**. Submit blank or whitespace-only required text, `0`,
   `-1`, `1.2345`, `1000000000`, or invalid `2026-02-30T09:00:00`: expect feedback
   and no save.
4. Enter customer `Manual order check`, channel `Phone`, product `Test product`,
   quantity `12.345`, received time `2026-10-20T09:45:13`. Save.
   Expect details with origin `application`, workflow `new`, reconciliation
   `not_applicable`, version 1 and populated UUID/creator/logged time.
5. Refresh the detail URL, return to Orders, reopen it, edit quantity to `15.500`,
   save and refresh again. Expect the changed value and incremented version.
6. Open the edit URL in two tabs. Save in tab A, then save different input in tab B.
   Expect a conflict in B with its input preserved. **Reload latest version**
   explicitly replaces it with A's saved value.
7. In browser developer tools block the order save request or go offline before
   saving. Expect an error with input retained, not navigation or a success message.
   Restore connectivity before retrying.
8. With a separate active quality/production/supervisor account, view Orders and
   confirm New/Edit are unavailable; direct mutation requests must return 403.
   Disable only the test account through Access and verify Orders is denied.
9. Test at phone width, tab through fields/actions, follow Production and Access
   (admin only), then sign out and refresh the order URL.

Traceability merged while this work was being completed. Shared navigation,
routes and contracts were combined to retain both modules, and API clients and
validators were regenerated from the combined contract. No canvas changes were made.


### Draft-retention regression

On an existing order's edit page, change a field without saving. Intercept only
`GET /api/orders/{that UUID}` with HTTP 500 (leave `/api/access` available) and
wait for the 15-second periodic refresh and retries. The refresh error should
appear above the still-mounted form, with the draft unchanged. Restore the GET
response and retry: recovery must not replace the draft or its captured version.
Then trigger a conflict using a second tab, fail that same GET again, and click
**Reload latest version**. The failed reload must retain the draft; only a
successful explicit reload may replace it. A confirmed 401/403 read must hide
the form instead of retaining protected content.

The separate Traceability task was not present in this fork at implementation time.
Changes here are additive to routes/contracts; preserve Traceability additions
when merging shared files. No canvas changes were made.

## Verification performed

### Manual-entry clarification verification

- Workspace typechecks and both Orders regression tests passed. Persistence,
  permissions, conflicts and audit atomicity were checked against session-local
  PostgreSQL temporary tables; no disposable operational orders were written.
- A browser pass with isolated network fixtures verified manual-entry copy,
  keyboard channel selection and focus return without submission, free-text
  channels, multiline messages, validation, save-error/conflict draft retention,
  save/detail/edit rendering, imported read-only views and 390px mobile layout
  without horizontal overflow.
- Browser persistence/auth responses were mocked; real persistence was verified
  separately by the PostgreSQL tests. Real staff-provider sign-in and production
  deployment were not tested in this clarification.

### Earlier Orders implementation verification

- Workspace typechecks passed. Full build passed with the port/base-path values
  above; existing UI sourcemap warnings are non-fatal.
- Eight regression tests passed (Orders boundary/integration tests and existing
  Production access tests).
- One signed-in browser pass verified the initially empty Orders view,
  create/list/detail/direct-refresh/edit persistence, field validation, stale-edit
  conflict and explicit reload, simulated HTTP 500 retaining the unsaved draft,
  quality-role direct API denial, inactive denial, sales access with no line,
  Production restriction with no line, admin Access navigation, missing-order
  handling, logout, 390px display and keyboard focus.
- Browser testing used a temporary OIDC identity, not a real staff account.
  Its order, audit events, grant and identity were removed; logout removed its
  session. A final database count confirmed operational orders remained empty.
  Workflows were restored without the test identity-provider override.
- A targeted follow-up browser regression confirmed draft and captured-version
  retention during periodic GET failures, recovery, and failed explicit conflict
  reloads; successful explicit reload replaced the draft, and confirmed 403 hid
  the form. It exposed misleading save-error wording on failed reload, corrected
  afterward by separating reload error state from the retained conflict state.
  That small message/state correction was typechecked and built, not browser-retested.

After combining Traceability, workspace typechecks and the full configured build
passed. The expanded API suite passed 15 of 16 tests, including all Orders and
Traceability tests. The existing `batches.integration.test.ts` requires an existing
active administrator and could not run successfully because none was available
in the current development database; no administrator was created to satisfy it.

Limitations: no real staff-provider sign-in or production deployment was tested.
Traceability's signed-in browser flow was not repeated after combining the modules.
The browser emitted one resource 404 during logout, but the signed-out state
rendered correctly.
