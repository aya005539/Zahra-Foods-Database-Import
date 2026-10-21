# Reservation approval

## Confirmed rules

Available capacity is `capacity_kg - committed_kg`. Committed already includes
reservations: do not subtract reservation totals a second time. Proposed plans
hold nothing. Admin approval atomically creates reservations and increases
committed by the approved quantities once. Completion never releases capacity.
An active admin can cancel only unchanged, unstarted reservations with no batch
links; cancellation requires a reason and releases the quantity once.

## Operations and data safety

- Orders remains the sole navigation destination. Active admins use Suggest
  Production Plan to select recorded schedules and explicit quantities, preview
  them, and approve. This is an admin-selected plan, not an automatically balanced
  allocation or a claim of verified product-to-line compatibility.
- GET `/api/reservation-plans/orders/:orderId` reports exact requested, noncancelled
  reserved (including completed), and outstanding demand.
- POST `/api/reservation-plans/preview` validates the current order version,
  outstanding demand, existing line/date and exact schedule capacity. No writes.
- POST `/api/reservation-plans/approve` and POST `/api/reservations` use the same
  atomic operation. Body: orderId, orderVersion, requestKey and 1–50 unique
  allocations containing scheduleId and decimal quantityKg.
- POST `/api/reservations/:reservationId/cancel` accepts version and reason.
  Cancellation is limited to reservations whose request hash identifies this
  approved workflow; unrelated existing reservations need provenance review.
- A transaction-scoped access-administration advisory lock protects fresh admin
  authorization and serializes operations with access revocation and order saves.
  Orders and schedules are also row-locked; schedules lock in ID order. Approval
  always revalidates, even after a successful preview.
- Existing request_key/request_hash columns implement replay protection with
  deterministic keys for each allocation. Canonical quantities and UUID casing
  are used. Matching retries return existing IDs; if a plan was later cancelled,
  replay conflicts rather than suggesting capacity is held or resurrecting rows.
  Changed payloads under the same key conflict.
- Reservation rows, schedule increments/decrements, order version/status and
  audit events commit together. Cancellation retries with the original version,
  reason and actor release nothing again. Other stale requests conflict.
- Unknown/nonfinite quantities, missing schedules/lines/dates and over-capacity
  schedules reject approval. Exact PostgreSQL numeric arithmetic is preserved.
  Reservation quantities obey existing numeric(12,3) storage; no rounding.
- Completed reservations remain counted against order demand. Order edits cannot
  change a reserved product or reduce demand below noncancelled reservations.
- Shared authentication is unchanged. Active admins are authorized, not a user
  inferred from display name or “owner” label. Other roles retain scoped reads.

## Scope and history

No persistent schema changes, migrations, operational seeds or historical edits
were made. whatsapp_orders remains read-only and is not added to committed totals.
Imported orders are not reservable until their historical demand is reconciled.
No automatic inference of historical inclusion, product compatibility, deadlines,
calendar, balancing, or batch fulfillment was added.

Plans are proposals in the current browser, not durable drafts awaiting another
person. Approval persists their allocations in the existing reservation table;
there is no new plan grouping table. A database-backed multi-person draft review
would require separately agreed behavior/storage.

## Verification

`pnpm --filter @workspace/api-spec run codegen` passed.
`pnpm run typecheck` passed.

`pnpm --filter @workspace/api-server exec tsx --test src/lib/reservation-approval.test.ts src/routes/reservations.test.ts src/routes/capacity.test.ts src/lib/orders.test.ts src/lib/production-access.test.ts`
passed 11 tests. The new HTTP/PostgreSQL test uses session-local temporary tables
and rolls them back, never writing public operational records. It verifies
approval/direct endpoint equivalence on retry, previews holding nothing, exact
inclusive capacity, overbooking/unknown schedule rejection, admin-only access,
stale order/version rejection, strict nested inputs, multi-allocation approval,
case-normalized UUID retries, changed-payload conflicts, cancellation exclusions,
repeat cancellation, and create/cancel audit-failure rollback.

### Concurrency hardening verification (2026-10-21)

The API explicitly starts READ COMMITTED transactions, so checks after waiting
on the shared advisory lock see the preceding transaction's committed result.
Capacity increments also defensively reject nonfinite/negative stored amounts
at the conditional UPDATE; releases require a positive finite quantity and
sufficient finite committed capacity. No reservation sum is subtracted from
schedule availability.

Live development schema inspection confirmed the existing NOT NULL UNIQUE
request_key constraint; no application schema migration was needed.

Command:
`pnpm --filter @workspace/api-server exec tsx --test src/lib/reservation-concurrency.test.ts src/lib/reservation-approval.test.ts src/routes/reservations.test.ts src/routes/capacity.test.ts src/lib/orders.test.ts src/lib/production-access.test.ts`

Result: 20 tests passed, zero failures. This includes eight new scenarios:
- Three independent orders competing for the last capacity: exactly one commits.
- Simultaneous identical submissions: same IDs, one increment and one audit.
- Same key with different payload: one success, one conflict.
- Concurrent and later cancellation retries: one release and one cancel audit.
- Cancellation racing a replacement approval: no overbooking or duplicate release.
- Insufficient capacity and failure on the second allocation's audit: all
  capacity/reservation/audit changes roll back, order version is unchanged.
- Cancellation audit failure: capacity, lifecycle, order version all roll back.
- Direct duplicate INSERT: existing database unique constraint rejects it.

These tests use separate PostgreSQL sessions and actual commits. Each race
queues all participants at a lock barrier and observes that they are waiting
before releasing it. Shared fixtures are isolated in a randomly named disposable
schema with no public search-path fallback; copied tables have no sequence
defaults or operational foreign keys. Fixture schema cleanup was verified.
No operational or historical records were modified, including whatsapp_orders.

The initial run found generated validator constants referenced before their
declarations; regeneration from the unchanged specification fixed it.
`pnpm --filter @workspace/api-spec run codegen` and `pnpm run typecheck` passed.
The initial race harness needed activity-snapshot refresh to observe newly
connected sessions; the corrected full suite passed. The API restarted cleanly,
and a fresh screenshot confirmed the sign-in page renders.

Guarantee boundary: these application mutation paths serialize all reservation
approval/cancellation transactions, use row locks and conditional numeric updates,
and commit audit evidence atomically. The existing unique key adds database-level
duplicate protection. Arbitrary external SQL writers can still bypass application
accounting rules; no new trigger or historical capacity constraint was introduced.
This is real database concurrency verification, not a throughput/load test or
production deployment test. Authenticated browser workflows were not rerun for
this backend-only hardening; the earlier browser evidence below remains separate.

Browser verification passed using stateful intercepted API responses on desktop
and 390px mobile: preview/approve, single request on double-click, stale-capacity
409, lost-response retry with the same key, refreshed demand/list/capacity,
reason-plus-confirmation cancellation, and absence of admin controls for staff.
No successful operational writes occurred. One cancellation attempt missed the
test interceptor and received 401 from the real API; the tester corrected the
interceptor and verified the successful flow against the fixture.
This was mocked-session UI verification, not real-login end-to-end testing.
