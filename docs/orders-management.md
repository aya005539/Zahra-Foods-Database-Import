# Orders Management

Orders is part of the existing Production application at `/orders`, with the same
sign-in, shell and API. The order workflow reads `orders`, never `whatsapp_orders`;
the capacity tab separately reads existing production lines and schedules.
No migrations, imports, backfills, seeds or order-to-line associations are used.

## Capacity Management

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
