# Unified Search

Open **Traceability** in the existing Production header (`/traceability`).
The shared sign-in and live line permissions apply. Active administrators can
see all records, including records without lines; other staff see batches on
assigned lines and lots connected to those batches. An unlinked lot is visible
only to an administrator. This deliberately does not grant Quality a new
global-access role.

## Search behavior

- Enter a complete raw ingredient lot, batch, or finished lot ID. Surrounding
  whitespace is removed; comparison is exact and case-sensitive.
- All three types are queried, regardless of prefix. A shared ID returns separate
  labeled matches. Input must be a single string of 1–200 trimmed characters.
- Raw lots expand consuming batches; finished lots expand constituent batches;
  batch matches expand themselves. Each batch includes its own ingredients and
  finished lots, without following sibling lots into unrelated batches.
- Legacy ingredient references and the newer linking table are unioned and
  deduplicated. No source data is changed.
- Supplier/customer values come only from the lot records, never from orders or
  product-name inference. Timestamps remain recorded wall-clock strings.
- Missing details and links are shown as warnings, not silently repaired.
  Missing customer/downstream links can be normal for unshipped work.
- Requests are aborted and sequence-checked so old results cannot replace new
  searches. Errors have a Retry action; no results are retained during a new
  search.

## Contract and tests

`GET /api/traceability/search?id=...` is defined in
`lib/api-spec/openapi.yaml`; generated client and validation helpers are committed.
It returns `query`, typed `matches`, and a permission-scope notice. Responses use
`Cache-Control: no-store`. There is no write endpoint.

```sh
pnpm run typecheck
pnpm --filter @workspace/api-server exec tsx --test \
  src/lib/traceability.test.ts src/routes/traceability.test.ts
```

Tests cover trimming, invalid/empty/array/oversized parameters, exact matching,
all three types with the same ID, multiple relationships, legacy-only/new-only
and duplicate links, missing supplier/line/customer/records, non-recursive
traversal, line scope, disabled users, HTTP 401/403/400/500 and recovery.
Fixtures use connection-local temporary tables and roll back; operational data
is never seeded, repaired, or backfilled. Real factory records are also searched
in a read-only transaction, using a temporary permission fixture rather than
creating an administrator in the application.

## Manual check

1. Sign in with an existing authorized account. If no active account exists,
   follow `docs/production-access.md`; this feature does not provision one.
2. Open Production, select **Traceability**, and refresh `/traceability`.
3. Enter an existing raw lot ID, press Enter, and inspect its consuming batches,
   their ingredients/suppliers, and finished lots/customers.
4. Search an existing batch ID with the Search button, then one of its finished
   lot IDs. Confirm the same recorded relationships remain grouped by batch.
   `RM-2026-0101` and `B-0091` are input examples, not promised existing records.
5. Try surrounding spaces, an unknown ID, a partial ID, and an empty field.
   Empty input must not send a request; partial IDs must not match.
6. Using browser network throttling, submit two different searches quickly.
   Only the latest submitted search may display. Block the search request to
   see an error, unblock it, then Retry.
7. Tab through navigation, input and button; submit with Enter. At 390px width,
   check nested cards and warnings remain readable. Return to Production and
   open Batch List to confirm existing navigation.
8. For line-scoped access, use an already-provisioned staff account and confirm
   that batches outside assigned lines are absent. Do not create test grants
   or operational records just to perform these checks.

## Verification boundary in this workspace

There was no active administrator available during implementation. Actual
database traversal was verified read-only using temporary permission fixtures.
Browser testing uses intercepted identity/access and search responses to verify
the UI without creating users or grants. This is not a claim that a real
signed-in search through the proxy was verified. That final environment check
requires an existing authorized identity; the steps above describe it exactly.
