# Read-only batch history

Scope: implement only the requested batch list, details, search and filters.
No batch creation, edits, corrections, schema changes, historical repairs or
authentication migration. Existing Replit Auth and Access administration remain.

## Data decisions

- Reads `batch_records` with an optional line-name join to `production_lines`.
- Batch number and product are case-insensitive literal substring searches.
  Percent signs and underscores are not wildcards. Shift is case-insensitive exact text.
- Production date uses the recorded production timestamp, not the entry date.
  From/To are inclusive calendar dates. Invalid dates/ranges are rejected.
- All filters combine with AND. Newest production timestamp first, missing dates
  last, then batch ID for stable pagination; 25 rows per page.
- Decimal kilograms are transported as strings, preserving precision and zero.
  Null/blank fields display “Not recorded”, never zero or a guessed value.
- Historical timestamps are returned as text and displayed without timezone
  conversion. The source has no timezone; the UI explicitly says so. The factory's
  current Palestine-time policy is not used to assign a timezone to old records.
- The legacy ingredient lot reference is shown only as a reference, not as proof
  of complete raw-material usage or quantities.
- Active admins see all historical records, including missing-line records.
  Non-admins see only explicitly assigned lines. All data SQL checks current active
  identity and grants; URL/query manipulation cannot expand access.
- Out-of-scope detail and nonexistent detail both return 404 to avoid disclosing
  other lines' batch existence. Explicit unauthorized line filters return 403.
- Loading, errors, empty results, invalid links, and permission refusals have
  separate states. An error hides cached record data. Access/data refresh on focus
  and every 15 seconds. Sign-out clears the existing query cache.

## Open and test

Run the existing managed API and Production workflows. Open the app preview,
sign in with an authorized account, then Production → **View batch records**.
Direct routes: `/production/batches` and `/production/batches/B-0091`.
The previously reported external-preview restriction is outside these pages;
this task does not change preview sharing or authentication.

1. As admin, expect all existing records (41 at implementation), 25 on page 1.
2. Search B-0091; expect the Roasted Salted Almonds record on line 1.
3. Combine product “Almond”, line 1, production date From/To `2026-08-24`,
   and shift `Morning`; B-0091 should match.
4. Open that batch. Expect `134.8 kg`, production `2026-08-24 06:45:00`,
   entry `2026-08-24 10:45:00`, and missing notes labelled “Not recorded”.
5. Refresh the detail route, then use Back to batch records: filters persist.
6. Clear filters, paginate, then search a nonexistent batch: expect an empty state.
7. Enter an inverted date range: expect validation, not a repaired date.
8. With a line-1-only worker, expect only line 1; direct detail B-0093 (line 2)
   must not reveal data. No assignments or inactive status denies Production.
9. Check phone width, keyboard focus and links. No create/edit controls exist.

## Executed checks

- `pnpm run typecheck` passed.
- `pnpm --filter @workspace/api-server exec tsx --test src/lib/batches.test.ts src/lib/production-access.test.ts`
  passed ten unit checks for filters, parameterization, scoping and permission rules.
- `pnpm --filter @workspace/api-server exec tsx --test src/lib/batches.integration.test.ts`
  passed against the development database using SELECT only. It checks counts,
  pagination, combined filters, exact quantity/timestamps, missing records, and
  unknown-identity denial. It requires an existing active admin and records;
  it never creates fixtures or grants.
- A focused authenticated browser pass verified all 41 admin records (25/16 pages),
  the combined B-0091 search, detail refresh/back preserving filters, empty and
  missing records, invalid range, clear filters, and out-of-range pagination.
- A temporary line-1 worker saw only its 21 records; line-2 details returned 404,
  line-2 filters 403, no assignments 403, and anonymous reads 401.
- Loading, recoverable 503/retry and nullable/zero display were checked using
  temporary read-response interception (not altered database records). Real
  record values were restored and rechecked after removing interception.
- Desktop and 390px mobile browser checks passed without horizontal overflow or
  unhandled JavaScript errors. Test identities/grants were cleaned up and workflows
  restarted with normal authentication. No historical records or schema changed.
