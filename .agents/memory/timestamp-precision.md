---
name: Timestamp evidence precision
description: Known precision loss when PostgreSQL timestamps pass through JavaScript Date.
---

Do not require nanosecond equality between original-entry evidence and a copy
that passed through JavaScript Date. Only accept the exact known representation,
not a broad time tolerance; retain full absolute instants for boundary decisions.

**Why:** PostgreSQL preserves microseconds while its default Node driver Date
result preserves milliseconds. A legitimate registered batch was wrongly marked
unknown because the entry copy lost 315 microseconds.

**How to apply:** Check the actual serialization path before interpreting a
precision difference as conflicting evidence. Do not extend entry-copy handling
to unrelated production timestamps or timezone-less historical records.
