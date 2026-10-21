# Persistent quality incidents

Traceability includes administrator-only incident recording and authorized
paginated history independent of the current search. Server-calculated safety
follows recorded directed consumption/output links only. Red overrides yellow;
unaffected records remain Unknown. Safety never confirms shipment, market
withdrawal or exhaustive recall coverage. See `quality-incidents-migration.md`
for migration approval, precise propagation rules and verification.

# Traceability

Open **Traceability** in the existing Production header (`/traceability`).
The shared sign-in and live line permissions apply. Active administrators can
see all records, including records without lines; other staff see batches on
assigned lines and lots connected to those batches. An unlinked lot is visible
only to an administrator. This deliberately does not grant Quality a new
global-access role.

## Search behavior

- Enter a complete raw ingredient lot, batch, or finished lot ID, or a partial
  ingredient, product, or recorded customer name. Surrounding whitespace is
  removed; IDs are exact and case-insensitive, names are literal partial matches.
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

## Ingredient Tracing

The **Ingredient Tracing** sub-tab uses the same read-only traversal and access
rules as **Unified Search**, but starts with an explicitly selected typed root.

- **Forward** searches raw material lot IDs or ingredient names.
- **Backward → Finished lot** searches finished-lot IDs or product names.
- **Backward → Batch** searches batch IDs or product names.
- Searches are case-insensitive, with exact IDs and literal partial names
  (percent, underscore and quotes are not wildcards). Customer names are not
  search terms in this tab. Each option shows its type, canonical ID, name and
  recorded supplier/customer/line detail. There is no automatic first-match selection.
- Results are ordered by canonical ID, 20 per page. Only authorized candidates
  enter pagination; no hidden totals are returned. Select an option to retrieve
  that exact canonical ID and type, not another name search.
- Forward trees group each finished lot beneath its recorded batch and show its
  recorded customer and ship date. Backward trees group ingredients beneath each
  source batch. Shared lots may appear under more than one parent because each
  association is real; sibling records never introduce new recursive branches.
- Supplier/customer names are plain text, not master records. Batch links use
  the existing batch detail page. Nothing in a trace implies batch approval.
- Missing records have explicit broken-reference warnings. Missing supplier,
  receipt date, production line, customer and ship date have contextual badges.
  No downstream record or ship date means **unrecorded**, not proof of corruption
  or shipment. Missing batch-reference warnings are administrator-only, so scoped
  users cannot learn whether inaccessible batches exist.
- Scope notices remain visible with zero results. Active administrators see
  global records; inactive or unassigned non-admin users are denied. Permissions
  are checked for every request and within the SQL snapshot.
- Changing query, direction, type or selected root clears the old tree. Requests
  are aborted and sequence-checked. Leaving the Ingredient Tracing tab unmounts
  it and cancels pending requests; Unified Search keeps its state.

Additional generated contracts:

```
GET /api/traceability/roots?type=raw_lot&query=flour&page=1
  -> { items: [{ type, id, name, detail }], page, hasMore, scopeNotice }
GET /api/traceability/root?type=raw_lot&id=<canonical selected ID>
  -> { query, matches, scopeNotice }
```

Both validate scalar inputs, allowed keys, types and bounds and send
`Cache-Control: no-store`. A selected root that disappeared or is no longer
authorized returns zero matches without disclosing which happened.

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

### Ingredient Tracing manual check

1. Open `/traceability`, focus **Unified Search**, and press Right Arrow to reach
   **Ingredient Tracing**. Confirm Forward is selected and the empty search
   field is shown, without a no-match or error message.
2. Enter an existing ingredient name and press Enter. Choose a specific lot from
   the result buttons; verify no tree appears until selection. Search its ID
   with a different letter case and confirm the same canonical option is shown.
3. Compare each displayed batch, finished lot, customer and ship date against
   its recorded relationship. A shared finished lot belongs under each linked
   batch; it must not connect the other batches to unrelated siblings.
4. Select **Backward**, then search and choose a finished lot. Check each source
   batch has its own ingredient/supplier branch. Select **Batch** and repeat by
   batch ID or product name. Follow a batch link and verify the existing detail page.
5. Where existing records permit, inspect unrecorded supplier/receipt/line/customer/
   ship data and broken-reference badges. Do not insert broken records to test.
   A missing ship date must not be described as a confirmed shipment.
6. Search an unknown name, then an empty string. Verify distinct no-match and
   required-input messages. If more than 20 roots match, use Next and Previous.
7. Throttle the network, select a root, then immediately change direction, type,
   query or selected root. The old tree must clear immediately and never reappear.
   Switch to Unified Search while a tree loads and return; no old tree should appear.
8. Block `/api/traceability/roots` or `/api/traceability/root` in browser developer
   tools. Confirm the relevant error and Retry action, unblock and retry.
9. Repeat at 390px width and with only Tab, Shift+Tab, Enter, Space and tab-list
   arrow keys. Confirm parent grouping, warnings and selection remain readable
   with no horizontal page scroll.
10. With an existing scoped account, repeat an empty search and a known permitted
    trace. Confirm the scope notice and absence of hidden IDs/counts. Use existing
    inactive/unassigned accounts only if available to confirm access denial.

## Verification boundary in this workspace

Database traversal, including typed lookup and selected-root retrieval, was
verified against existing records read-only using temporary permission fixtures.
Browser testing uses intercepted identity/access and trace responses to verify
the UI without creating users or grants. This is not a claim that a real
signed-in search through the proxy was verified. That final environment check
requires an existing authorized identity; the steps above describe it exactly.

The browser pass covered both tabs, directional trees, typed selection, errors
and retry, stale responses, keyboard interaction, mobile layout and access states.
Reusable fixtures are in `docs/testing/ingredient-tracing.playwright.mjs` and
`docs/testing/traceability-search.playwright.mjs`. They require Playwright and its
Chromium browser in the test runner:

```sh
BASE_URL=https://<preview-host> node docs/testing/ingredient-tracing.playwright.mjs
BASE_URL=https://<preview-host> node docs/testing/traceability-search.playwright.mjs
```

The workspace does not currently resolve the standalone `playwright` package;
the browser pass ran in the browser-testing environment instead. Both scripts
were syntax-checked. The legacy no-match locator was corrected and the new
script's overlapping-ID fixture was tightened to follow the typed API contract
after that pass; those script-only adjustments were not rerun end-to-end.
