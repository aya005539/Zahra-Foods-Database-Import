# Grouped raw-material catalogs

## Preservation and scope

This feature is read-only: no migrations or operational data writes. It groups
exact labels for display before pagination. The existing catalog identity keys,
receipt picker APIs, detail routes and per-identity receipt counts are retained.
Supplier detail is an additive read endpoint. Receipt creation continues through
the existing endpoint and explicit register selections.

During development inspection on 2026-10-21 the historical lot count was 15 and
its checksum remained `413633954bef9a7fbf1799692f4f9dd8`. There were 16 material
register entries, 6 suppliers and 0 receipt sidecars. These are observations of
the current workspace, not changes made by this task or production claims.

## Automated checks

Passed:

```sh
pnpm --filter @workspace/api-server exec tsx --test ../../lib/db/raw-materials.test.mjs
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/production run typecheck
```

The suite uses a separate disposable database. Group-specific assertions cover:

- 44 exact-name groups across three pages, with mixed source entries inside each.
- Case and spacing variants, unknown/empty/whitespace names, registered-only and
  historical-only groups, multiple registered IDs retaining distinct actions.
- Matching receipt counts versus all-receipt counts under supplier/date/unknown
  filters; unrelated identities excluded.
- Registered-only picker pagination unchanged.
- Each material entry's original detail key and supplier historical versus
  registered receipt lists, including supplier detail pagination.
- Strict queries, active access requirements, unavailable identities, actual
  HTTP group and supplier-detail endpoints.
- Byte-equivalent row snapshots before and after all grouped read operations.

Initial fixture assertions were adjusted to select an exact supplier name from
contains-search results and account for all receipts already inserted by the
shared disposable fixture. The final suite passed.

## Browser result

A signed-in, read-only browser pass verified one Chili Flakes group with separate
historical (1 receipt) and registered (0 receipts) identities, exact material
detail links and preselection, six grouped suppliers, and separate historical/
registered supplier dialogs. Al-Noor Farms showed three historical receipts and
zero registered receipts. Its new-receipt action preselected only the supplier.
No save/import/register actions were submitted.

Material supplier filters showed only the three matching name groups with
matching/total counts; clearing restored all 16 material groups. Supplier searches
and clearing restored six supplier groups. Live grouped and supplier-detail GETs
returned 200. Desktop and 390px mobile cards/dialogs fit with internal scrolling
and without horizontal overflow. Temporary test authentication was removed and
managed workflows restored. No business data was written.

Multi-page grouping and ambiguous registered IDs were verified using disposable
fixtures, not the browser's smaller operational catalog.
