---
name: Recall evidence boundaries
description: Scope and interpretation constraints for recall summaries.
---

Recall summaries are evidence from the authorized trace result, not a shipment ledger
or a globally exhaustive recall assessment. Do not recursively expand sibling links,
infer customer deliveries, or total free-text finished-lot quantities.

**Why:** The requested recall workflow explicitly excludes inferred customer links,
shipment ledger creation, recursive expansion, and disclosure of restricted batches.
Recorded quantities may include arbitrary units and are not batch allocations.

**How to apply:** Keep identity tied to successfully resolved records, carry scope and
missing-link warnings into every report format, and distinguish “not recorded” from
zero or no impact. Changes to recall execution or coverage require separate scope.

## Separate search scopes

Unified Search should show direct matching evidence; a customer/finished-lot
search must not include other customers' sibling outputs. Ingredient Tracing
expands from the matched raw lots (or the immediate matched batches' raw lots)
to all accessible batches sharing those exact lots, including their outputs.
Do not equate matching ingredient names with a shared lot or recursively expand
through newly discovered sibling ingredients. Typed recall reports retain their
existing bounded scope.

**Why:** On 2026-10-21 the user explicitly requested distinct direct-search and
shared-material impact views, superseding the earlier identical tab behavior.

**How to apply:** Keep both scopes permission-filtered, use recorded links only,
and do not silently apply the expanded ingredient scope to recall exports.

## Unified entry and safety evidence

The user now requests one search field with summary cards and a per-result full-tree
action, replacing tab switching. Preserve direct summary versus expanded tree scope.
Tree reports must retain their explicit evidence boundaries.

**Why:** The single-search request supersedes the earlier two-tab presentation,
not permission boundaries or the prohibition on inventing historical links.

**How to apply:** Treat each tree action as an exact typed selection. Never infer
compromised/safe status from expiry, a search match, or absence of warnings.
Until an authoritative safety-status source is agreed, show Unknown rather than
false red/green classifications.
