# Raw material lot consumption

## Updated entry policy

The user changed the original optional-entry policy: all **new registrations**,
including drafts, now require at least one lot and a positive consumed quantity
for every lot. An empty collection or omitted quantity is rejected by the server
and the form. Historical unknown quantities and missing links remain readable;
existing records are not backfilled. Older requests without usage no longer pass
new-registration validation, even if a matching request key already exists;
their previously saved batch can still be read in Batch Details.

The first lot selector is visible immediately, with a paged list of existing lots
loaded before typing. Search filters that list by ID or ingredient. Selecting
a lot shows ingredient, supplier, received date and expiry date; absent catalog
values explicitly say **Not recorded**. Dates are date-only strings, with no
timezone conversion. These details do not certify stock or expiry eligibility.

Verification of this update: contract generation, workspace typechecking and all
10 targeted tests passed. Tests cover missing/empty usage and omitted quantities
for both modes, blank-search browsing, exact supplier/date fields and null dates,
as well as existing transactional and authorization checks. The browser results
later in this document describe the earlier optional version; this follow-up's
interactive list and details were checked in code, not in a second browser pass.

### Current manual check

1. Sign in with recording access and open `/production/batches/new`. A first lot
   row and paged list should appear without entering search text.
2. Enter a unique batch ID and an authorized line. Save as draft without choosing
   a lot or consumed kg: expect row errors and no saved batch.
3. Choose an existing lot from the list. Expect its ingredient, supplier, received
   date and expiry date beneath the selection, or **Not recorded** for absent data.
4. Filter a second row by ingredient or ID and select a different lot. Verify
   same-ingredient lots remain distinguishable by ID. Change the selection and
   verify the displayed details change, rather than retaining the old lot data.
5. Leave kg blank for either lot: saving must fail. Enter `12.340` and `0.001`,
   save as draft, open the saved batch and refresh: both quantities must persist.
6. Remove every row: saving must fail with an add-lot error. Add a row again:
   the list should load automatically.

The sections below retain the original implementation and verification record;
their optional-entry rules and manual expectations are superseded by this update.

## Scope and decisions

New Batch accepts an optional collection of existing raw-material lots, with
independent consumed kg. Two lots of the same ingredient are separate records.
Identical lot IDs are rejected with row-specific errors, never aggregated.
The bounded recording lookup searches IDs and ingredient names, 20 results per
page, including unused lots. It uses the shared catalog and recording permission,
not trace-search visibility, stock checks or expiry eligibility.

No usage means **Not recorded**, not zero. A known lot without a quantity is
stored as SQL NULL and displayed as **Quantity unknown**. Lists may be partial.
Neither drafts nor complete records gain a usage-completeness requirement.

Consumed quantities are decimal strings throughout, with 1–9 integer digits
and up to 3 fractional digits, positive and at most `999999999.999`, matching the
existing junction's numeric(12,3) storage. Extra precision is rejected, not
rounded; signs, exponents, NaN and Infinity are rejected. Production output kg
keeps its existing unconstrained decimal policy. Registration accepts up to 100
usage rows per request. Removing a row before saving omits that row entirely.

The batch, junction links, registration metadata and audit evidence commit in
one transaction. Link origin and creator are server-owned. Identical request-key
retries do not insert again; changed usage conflicts. Omitted or empty usage keeps
the pre-feature request hash, permitting older requests to replay.

Details prefer a junction row over the same legacy reference, preserving its
recorded quantity. Legacy-only links have unknown quantities. There are no
historical writes/backfills. Existing edits and renames preserve junction data;
the ordinary edit contract does not accept a replacement usage collection.
Existing traceability discovers the new links without a graph redesign.

## Automated verification

Commands:

```sh
pnpm --filter @workspace/api-spec run codegen
pnpm run typecheck
pnpm --filter @workspace/api-server exec tsx --test src/lib/batch-registration.test.ts src/lib/batches.integration.test.ts src/lib/traceability.test.ts
```

Code generation and workspace typechecking passed. The targeted suite passed
10 tests, including isolated PostgreSQL schemas for writes. Coverage includes
same-ingredient/different-lot persistence, unknown quantities, existing draft and
complete requirements, row errors, exact decimal bounds, invalid references,
permissions, lookup pagination and unused lots, concurrent identical retries,
altered-key conflicts, audit evidence and forced audit-failure rollback,
legacy/junction deduplication, existing edits/rename preservation and tracing.
Existing read-only integration checks do not alter factory records.

A signed-in browser pass used a unique test identity and fixture line/lots,
then removed its fixtures. It verified two same-ingredient lots with independent
quantities, duplicate/precision validation blocking save, a third lot with unknown
quantity, successful draft save, detail navigation and refresh persistence, a
separate no-usage draft showing Not recorded, and a usable 390×844 layout without
document-level horizontal overflow. The tester did not click Remove; that
control was checked in code (it filters the selected row by index and clears
stale row errors), not exercised in the browser. Manual removal steps remain
listed below. No production environment was tested.

## Exact manual UI checks

Use a designated development test account with active recording access and a
test line. Have a test administrator prepare three existing test lots:
`QA-USAGE-A` and `QA-USAGE-B` named `QA flour`, and `QA-USAGE-C` named `QA salt`.
Lot creation is deliberately not included in this UI. Use unique batch IDs for
each run. Saves are real audited records; do not run on historical batches.

1. Open **Production → New Batch** (`/production/batches/new`). Enter a unique
   batch identifier and select your authorized line. Leave other fields blank.
2. Click **Add a lot**. Search `QA flour`, choose `QA-USAGE-A`, and enter consumed
   kg `12.340`. Add another row, search `QA flour`, choose `QA-USAGE-B`, enter
   `0.001`. Both same-name ingredients must remain independently selectable.
3. Add a third row and click its **Remove** button. The first two rows and their
   quantities must remain unchanged. Add a new third row, select `QA-USAGE-C`,
   leave consumed kg blank.
4. Click **Save as draft**, then **View saved batch**. Expect three lot rows:
   `12.340 kg`, `0.001 kg`, and **Quantity unknown**. Refresh; the same three rows
   must remain, with an incomplete-draft label and original entry time.
5. Return to New Batch with a new ID. Add `QA-USAGE-A` twice and save as draft.
   Expect an error on the repeated row and no save. Remove the duplicate.
   Try `0`, `-1`, `1e3`, `1.0000`, `1000000000`, and `NaN` as consumed kg:
   each must be rejected. `0.001` and `999999999.999` must pass validation.
6. Add a row with consumed kg but no lot. Save: expect a choose-lot error.
   Remove that row. Select a lot but leave kg blank: save must succeed as unknown.
7. Save another draft with only ID and line, adding no lots. Open details and
   refresh: expect **Not recorded**, not zero or a claim of no consumption.
   For a complete record, fill the existing product, shift, output kg and produced
   time fields but omit usage: saving as complete must still work.
8. Open the first saved test batch, click **Edit**, change notes with a reason,
   and save. Then edit its identifier to another unique test ID and save with a
   reason. The same quantities and unknown row must survive both changes.
9. Search `QA-USAGE-A` in existing **Traceability**. The newly linked authorized
   batch must be discoverable. This is link evidence, not inventory availability.
10. With an account lacking recording permission, New Batch and lot lookup must
    be denied. With an account lacking access to the batch's line, batch details
    must not reveal usage.

Invalid references, exact request-key replay/altered retries, forced transaction
rollback and legacy deduplication are reproducible in the isolated automated
suite above, rather than by manipulating historical records in the UI.
No production deployment, production data mutation, inventory deduction or
usage correction workflow is part of this change.
