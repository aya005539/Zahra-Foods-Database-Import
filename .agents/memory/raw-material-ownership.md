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

The user approved the exact additive register/receipt-sidecar schema and
development-only migration on 2026-10-21. Relationships are intentionally
application-validated, without foreign keys, to avoid enforcement triggers on
existing tables.

**Why:** PostgreSQL foreign keys install triggers on referenced tables; that
would violate the explicitly approved isolation boundary.

**How to apply:** Preserve the transaction-level reference checks and document
that direct SQL writers bypass them. Any stronger schema constraint or
production rollout needs separate authorization.
