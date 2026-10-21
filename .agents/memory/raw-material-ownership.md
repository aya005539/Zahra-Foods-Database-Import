---
name: Raw-material ownership boundary
description: User-mandated isolation and migration approval for materials and suppliers.
---

Member 3 denotes code ownership, not a permission role. The Raw Materials &
Suppliers section must remain separate from Member 1 Traceability; do not change
or reuse its feature components, query implementation, or recall functionality.
Historical raw lots must retain original strings and nulls. Equal recorded names
are not proof of registered identity; no historical matching or backfill.

**Why:** The user explicitly scoped separate ownership and preservation of
recorded evidence, and prohibited invented receipts or relationships.

**How to apply:** Independent registers must not fabricate lots. New receipts
insert exactly the original five lot fields, with explicit register selections
recorded separately. Show the exact additive schema and obtain approval before
non-disposable migration. Never migrate production or deploy under this scope.
Initial creation permission is active administrators only; catalog reads use
active Production access and downstream evidence enforces current line scope.

## Existing names in the registers

The user requests making old material and supplier names from raw_ingredient_lots
available as registered choices for new receipts, alongside new registrations.
This permits planning additive catalog population, not historical receipt backfill.

**Why:** Existing recorded-name groups cannot be selected in the receipt form;
the user explicitly wants to reuse these names without retyping them.

**How to apply:** Preserve historical strings, nulls and links. Copying a name
into a register does not prove historical entity identity or authorize merging
similar names. Keep explicit register selections for newly recorded receipts.

Group identical catalog labels for display rather than repeating historical and
registered cards at the top level. Retain distinct identities and receipt counts
within each group.

**Why:** The user found the repeated names confusing after importing the labels.
Presentation grouping solves that issue without asserting historical identity.

**How to apply:** Exact-name display grouping is allowed; it must not be used to
merge register IDs, assign old receipts or deduce supplier/material associations.

The user approved the exact additive register/receipt-sidecar schema and
development-only migration on 2026-10-21. Relationships are intentionally
application-validated, without foreign keys, to avoid enforcement triggers on
existing tables.

**Why:** PostgreSQL foreign keys install triggers on referenced tables; that
would violate the explicitly approved isolation boundary.

**How to apply:** Preserve the transaction-level reference checks and document
that direct SQL writers bypass them. Any stronger schema constraint or
production rollout needs separate authorization.

Treat every development workspace as a separate migration target. A code merge
alone is not proof that the separately approved register schema exists in main.

**Why:** An earlier task reported successful development application, but the
next development workspace had none of the approved tables and both authenticated
catalog endpoints returned 500. Mocked browser checks hid the integration gap.

**How to apply:** Record the actual database identity and live authenticated
catalog responses; distinguish disposable persistence tests and mocked layout
tests from that evidence. Confirm main separately rather than implying a task
workspace migration repairs it.

The user explicitly approved guarded development-only post-merge application
of the already-approved schema on 2026-10-21, superseding the earlier exclusion
of setup automation. This does not authorize production or startup migrations.

**Why:** Task workspace database changes do not transfer to main by code merge,
and the task cannot authenticate main using its own temporary sessions.

**How to apply:** Apply only if wholly absent, verify compatible existing
schema, and fail on partial/incompatible state. Record actual main results from
post-merge checks, never substitute task-preview evidence.

Development workspaces can expose `REPLIT_ENVIRONMENT=production`; this labels
platform infrastructure rather than proving the app is deployed.

**Why:** The development-only guard initially rejected the confirmed task
workspace based on this label. Official deployment detection instead uses
`REPLIT_DEPLOYMENT=1`; development URLs use `REPLIT_DEV_DOMAIN`.

**How to apply:** Guard migration entrypoints using the deployment marker,
application production mode, and presence of a development domain. Do not
interpret the infrastructure label as database-environment identity.
