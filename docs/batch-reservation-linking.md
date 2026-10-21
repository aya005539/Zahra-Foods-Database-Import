# Batch-to-reservation linking

The existing Orders reservations list and batch detail page expose
**Batch / reservation allocations**. All current line-scoped readers can inspect
visible links and choices. Only active administrators can confirm a new link.

## Safety boundaries

- No schema changes, setup scripts, fixtures, historical backfills or data repairs.
- Explicit confirmation is required. Input uses the immutable batch registration
  key, reservation ID, current evidence versions and positive decimal kilograms
  fitting numeric(12,3). Product names are compared exactly.
- Eligibility requires recorded application approval evidence. The production
  date is the registered production instant in Asia/Gaza, checked against the
  recorded local production timestamp, never entry time or shift boundaries.
- PostgreSQL numeric totals include every existing allocation. Batch output
  retains its existing precision. Inconsistent historical links block new links.
- The shared advisory lock coordinates access changes, cancellation and batch
  corrections/reviews. Linking additionally locks both parents, registration,
  order and schedule and rechecks eligibility and totals in READ COMMITTED.
- A link, its actor/time/approval audit and reservation execution status are one
  transaction. Partial allocation is in_progress; full allocation is completed.
  Committed capacity and order fulfillment are not changed.
- Existing pairs cannot be topped up or edited. An identical retry recovers the
  original allocation; a different quantity conflicts. Registration identity
  follows renames while the audit retains the original batch identifier.
- Linked product, line, production time and approval cannot be invalidated.
  Notes, expiry, safe renames and output corrections above allocation remain
  available with the existing correction reasons and audit behavior.

## Verification

Safe suite (connection methods are replaced with throwing functions):

```
pnpm --filter @workspace/api-server exec tsx --test src/lib/batch-allocations.safe.test.ts
pnpm run typecheck
PORT=5173 BASE_PATH=/ pnpm run build
```

The safe suite verifies contracts, exact decimal rules, compatibility, correction
guards and transaction protocol using in-memory query doubles. It is NOT proof
of actual SQL writes, database rollback, uniqueness or concurrent transactions.
Read-only SQL checks may validate evidence graph syntax and scoped view responses
inside an explicit READ ONLY transaction ending with ROLLBACK.

Still required before relying on production writes: an authorized prepared
isolated database and signed-in browser acceptance. Verify actual persisted
links, both concurrent ceilings, cancel/edit/review/revoke races, audit rollback,
duplicate requests, changed-quantity retries, renames, history preservation and
the two UI entry points. No application database fixture writes are authorized.

In that isolated acceptance environment: open Orders > Reservations (or a batch
detail), expand allocations, select an eligible choice, enter a positive quantity,
check the confirmation and submit. Reload both views to verify persistence and
remaining quantities. Test a non-admin to confirm read-only controls. Do not
perform these write checks against the application database during this task.
