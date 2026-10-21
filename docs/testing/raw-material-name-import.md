# Raw-material list and existing-name import verification

## Scope

The receipt selectors request registered entries before server pagination.
Catalog search suggestions retain the existing contains-search meaning, including
separate historical recorded names. Creating a register entry in a receipt dialog
does not submit the receipt. Only explicit receipt saving creates a lot/sidecar.

The development-only import requires active administrator access, a reviewed
source-name token, and explicit confirmation. It creates catalog labels only.
Exact name matches are skipped; multiple exact register matches, blank/null names,
and values rejected by register validation require review. Case/spacing variants
remain distinct. No historical lot or receipt sidecar is backfilled.

The source token is bound to the authenticated subject and exact source-name list.
It intentionally excludes register counts so successful retries are harmless.
Application registration, import, receipt and access writers share the existing
transaction lock. Direct SQL writers bypass these application safeguards.
Import is not enabled in production and is never run on startup or post-merge.

## Observed development baseline

On 2026-10-21, the application development database (`heliumdb`) had all three
approved register tables, zero material/supplier entries, zero receipt sidecars,
and 15 historical lots containing 15 distinct material and 6 supplier names.
No null/blank/overlength source names were found.

Historical lot checksum before implementation verification:
`413633954bef9a7fbf1799692f4f9dd8`

This is a development observation, not a statement about deployed data.
Real historical-name import is awaiting explicit admin confirmation in the UI.
No migration or schema changes are part of this feature.

## Automated verification

Command:

```sh
pnpm --filter @workspace/api-server exec tsx --test ../../lib/db/raw-materials.test.mjs
```

The suite creates and drops a separate disposable database. It covers the original
receipt/evidence flow plus:

- Registered-only filtering before pagination and query validation.
- Exact duplicates, case/space variants, missing/invalid source names and
  ambiguous existing register identities.
- Actual HTTP preview, confirmation, same-origin enforcement and repeat apply.
- Shared-lock concurrency using separate sessions for two applies and a competing
  ordinary registration; only one register entry per exact name is created.
- Invalid/stale confirmation tokens, disabled/non-admin users, permission revocation,
  audit failure rolling back the whole import.
- Equality of historical lots, sidecars and traceability relationships before/after import.
- Development guard rejecting missing target evidence and deployment/production markers.

No disposable test result proves an import has been applied to the main workspace.

## Browser verification

A real authenticated synthetic-admin browser pass verified both catalog routes,
the live import preview (15 material + 6 supplier candidates, HTTP 200), explicit
confirmation enabling/disabling, registered-only receipt selection, keyboard
selection, duplicate-name HTTP 409 recovery, and inline creation of one synthetic
material and supplier without losing the receipt draft or submitting it early.
One synthetic receipt saved (HTTP 201) and its explicit supplier association and
dates survived reload. Desktop 1024px and mobile 390px views had no document-wide
horizontal overflow. Only first-page picker browsing was exercised in-browser;
multi-page registered catalogs were covered by disposable database tests.

The real-name import was deliberately not applied. All synthetic material,
supplier, receipt, sidecar, audit, grant and session records were removed; auth
overrides were cleared and managed workflows restored. Historical data remained
unchanged. Both frontend and backend typechecks and the disposable test suite
passed. Report-generation and unrelated Traceability flows were not changed.
