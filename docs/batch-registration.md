# New Batch registration

## Scope and decisions

New Batch is at `/production/batches/new`, inside the existing Production app.
It creates records only. Approval, draft editing/completion, corrections,
ingredients, inventory and order allocation are not implemented here.

- Active production staff need assigned lines and recording permission. Active
  administrators retain all-line recording access. Supervisors do not gain a
  recording permission merely because they can approve.
- Identifiers are manually supplied, unique and case-sensitive, matching the
  existing database primary key. Outer whitespace is removed by the form;
  direct API callers must supply the identifier without outer whitespace.
- Products are distinct nonblank product names from batch history accessible
  to the current user (across their authorized lines). There is no fabricated
  product catalog and no inference that a product is compatible with a line.
  No accessible products means only a product-incomplete draft can be saved.
- Shift choices are Morning Shift and Evening Shift, with no assigned hours.
- Quantities are positive plain decimal strings, persisted as exact PostgreSQL
  numeric values. There is no three-decimal limit. Signs, exponent notation,
  commas, nonfinite values and zero are invalid. PostgreSQL's storage limits
  (131072 integer digits, 16383 fractional digits) still apply.
- Asia/Gaza follows the user's detailed timestamp instruction, taking precedence
  over the conflicting Asia/Hebron dropdown answer. The server resolves local
  dates using DST-aware IANA rules. Gaps are rejected; overlaps require explicit
  earlier/later selection. No future-time, backdate, delay or shift-end rule.
- New drafts require identifier, line, at least one raw-material lot and a positive
  consumed quantity for every lot; other supplied values must be valid.
  Complete records require identifier, line, product, shift, quantity and actual
  production time. Neither kind is approved. Historical status stays unknown.
- New entry time is set at first persistence by the database. New production and
  entry instants are separate from local wall-clock fields. Imported values
  remain unchanged and timezone-unknown, with no retroactive classification.

## Migration and safety

Run `node lib/db/setup-batch-registration.mjs`. This repeatable additive migration
creates `batch_registrations`, referencing existing batch IDs, with state,
missing fields, instants, creator, timezone and unique submission-key metadata.
It does not backfill or update historical rows. `scripts/post-merge.sh` runs it
after the existing access migration. Never run Drizzle push on factory tables.

Creation, metadata and audit are committed in one transaction. A shared access
administration lock prevents concurrent permission changes during creation;
database primary/unique keys enforce identifier/submission uniqueness. Replaying
the same key, actor and payload returns the existing record and original entry
time. A changed payload or actor with that key is rejected. Current recording
and line permissions are checked even on replay. Duplicate IDs never overwrite.
The shared lock deliberately serializes registrations with access administration;
this favors integrity over high-throughput parallel recording.

The form retains a submission key for the unchanged request while it remains
mounted. A network/5xx error explains that saving is uncertain and offers a safe
unchanged retry. Reloading loses the form/key; the batch-ID unique constraint
still prevents a second record. History should be checked before changing the
identifier after an uncertain save. Cookie-authenticated POSTs require the same
origin and JSON. Strict runtime validation rejects unknown/protected fields.

Traceability adds explicit draft/unapproved warnings without claiming ingredient
or downstream links. Orders behavior and historical links are unchanged.

## Automated verification

- `pnpm --filter @workspace/api-server exec tsx --test src/lib/*.test.ts`
- `pnpm run typecheck`

Registration tests use a uniquely named disposable PostgreSQL schema, including
real concurrent connections and HTTP route calls. They cover complete/draft,
exact decimals, supplied invalid and protected fields, timestamps, DST
gap/overlap, scoped products, empty choices, administrator override, role/line
denial and revocation, duplicate/concurrent/replayed requests, original entry
time, same-origin/auth enforcement, legacy-unknown reads, traceability warnings
and audit-failure rollback. The schema is removed afterward; no imported
factory rows are changed. Existing Orders, batches, access and traceability
tests run alongside these checks.

The signed-in browser pass verified real complete/draft saves and details,
single-line default, multi-line selection, duplicate/zero/negative errors, DST
gap and earlier overlap selection, denied access after removing test assignments,
Orders loading, draft Traceability warnings and a mobile viewport. A simulated
500 after a real successful commit retained values; unchanged retry returned
exactly one registration and one audit row. Loading/error/empty-product display
states used request interception (empty-state saving was not browser-tested;
the real empty-product draft path is database-tested). Browser fixtures were
removed afterward. A separate rapid-double-click browser action was not run;
concurrent same-key creates are covered by the database tests.

After that browser pass, reserved-ID routing was hardened: generated detail
links use `/production/batches/{encodedId}/view`, while historical ordinary
detail routes remain available. Choices use a separate API namespace, so
`new`, `choices`, slash and percent-containing IDs remain usable. This final
route change was typechecked and verified with HTTP fixtures, not another
signed-in browser pass. No production deployment or production database was
tested.

## Manual test steps

Use a designated test account and unique identifiers. Manual saves are real,
audited records; there is intentionally no delete or draft-edit action.

1. Sign in. An administrator grants an active **production** role plus one line,
   or use an existing active administrator. Open **Production → Register a
   batch** (also available from **Batch records**).
2. With one authorized line, confirm it is selected automatically. With multiple
   lines, select one; no unassigned line should appear. A quality/supervisor-only,
   inactive, unprovisioned or unassigned non-admin account cannot register.
3. Enter a unique identifier, e.g. `QA-BATCH-20261020-001`, choose an existing
   product, line and **Morning Shift**, enter `12.3456789`, and enter
   `2026-10-20 09:00:00`. Click **Save as complete** once or twice rapidly.
   Expect one saved batch labelled **Complete, not approved**, with a separate
   automatic entry time. Open its detail and batch history.
4. Register another with a new ID and only a line. Click **Save as draft**.
   Expect **Incomplete draft, not approved** and missing product, shift, quantity
   and production time. **Save as complete** with those fields absent must fail.
5. Try quantities `0`, `-1`, `NaN`, `1e3`, or `1,25`, including on a draft.
   Expect a quantity error and retained input, not a saved invalid batch.
   A positive quantity such as `0.00000001` is valid.
6. Reuse an existing identifier with otherwise valid inputs. Expect an inline
   duplicate identifier error; the old record remains unchanged.
7. For a new ID, enter `2025-04-12 02:30:00`. Expect a nonexistent Gaza time
   error. Enter `2025-10-25 01:30:00`; expect earlier/later selection. Select one
   and save. The detail must show the selected Gaza occurrence/UTC offset.
8. Disconnect networking just before save, or use browser developer tools to
   simulate a failed response. Keep inputs unchanged and retry after restoring
   networking. Expect one record, not two. Do not change the ID to retry.
9. On a line with no accessible product history, expect a clear no-products
   explanation and a usable draft action, not invented options. If choices fail
   to load, expect an explicit error and retry control.
10. Search the saved draft in **Traceability**. Expect a not-approved warning
    and missing-link notices, not approval or invented material links. Open
    **Orders** and a historical batch; their prior data should be unchanged.

Approval and completing a saved draft require a future separately authorized
workflow. Do not use the creation form to replace or correct an existing batch.
