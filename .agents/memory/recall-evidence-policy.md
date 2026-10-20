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
