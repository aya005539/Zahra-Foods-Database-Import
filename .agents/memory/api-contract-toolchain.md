---
name: API contract composition
description: Code generation limitations when composing strict writable request schemas.
---

Avoid YAML merge keys when composing OpenAPI request properties in this workspace.
Keep a flat object for request bodies that need strict unknown-field rejection.

**Why:** The installed generator treated YAML merge keys as literal properties.
An `allOf` request generated a Zod intersection instead of an object supporting
`.strict()`. Both can silently invalidate assumptions about the writable boundary.

**How to apply:** After changing schema composition, inspect generated validator
shape and exercise real valid and protected-field requests, not typecheck alone.

Nested request objects also need runtime strictness checks: the generator may
strip unexpected nested properties despite `additionalProperties: false`.

**Why:** A valid top-level strict boundary did not reject protected fields in
nested collection items during contract testing.

**How to apply:** Exercise nested unknown/protected fields whenever introducing
writable collections; enforce strict nested objects at the runtime boundary.

Keep the seven-table workbook import schema unchanged when adding operational
fields; apply those fields through additive migrations after import.

**Why:** Import verification compares every typed column with original workbook
rows. A new non-null default differs from the workbook's absent/null value and
rolls back an otherwise valid fresh import.

**How to apply:** Test the fresh-schema typed comparison before and the
repeatable migration after any additions to imported tables.
